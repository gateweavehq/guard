import { env } from "cloudflare:workers";
import handler from "@tanstack/react-start/server-entry";
import { db, handleAuthRequest } from "./server/auth";
import { impactsWent, scanCredentialImpactDue } from "./server/connections/credential-impact-feed";
import {
	type CredentialImpactSettings,
	credentialImpactBinding,
} from "./server/connections/credential-impact-settings";
import { SCAN_LEASE_MS, scanDue, scansWent } from "./server/connections/scan";
import { pruneExpired } from "./server/db/prune";
import { noticeMailer } from "./server/email";
import { parseSender } from "./server/email/mailer";
import { finishAnswer } from "./server/finish-answer";
import { IDLE, jobsHealth, runJob } from "./server/jobs";
import { handleMcpRequest, isMcpRequest } from "./server/mcp";
import { sendAlerts, sendDigests, sendWebhookNotices } from "./server/notifications/send";
import { anySealed, resealSecrets } from "./server/reseal-secrets";
import { newNonce, withSecurityHeaders } from "./server/security-headers";
import { sweepConnect } from "./server/track/connect";
import { reportDue } from "./server/track/report";
import { deliverWebhooks } from "./server/webhooks/deliver";

export { RateLimiter } from "./server/rate-limit";

/** The hourly Cron Trigger, as `wrangler.jsonc` writes it. The other one is the daily run. */
const SCAN_CRON = "0 * * * *";

/** OAuth discovery documents for MCP clients. Better Auth serves them at the root. */
const OAUTH_DISCOVERY =
	/^\/\.well-known\/(oauth-protected-resource|oauth-authorization-server|openid-configuration)(\/|$)/;

/**
 * A branch's Preview gets none of the Worker's bindings or secrets, and accounts can't be run safely
 * without the database and the secret. So such a deployment serves nothing else.
 */
function notSetUp() {
	return new Response(
		"This deployment has no database or no BETTER_AUTH_SECRET, so it serves nothing. A Preview of a branch gets neither by itself: see Preview builds in docs/self-hosting.md.\n",
		{ status: 503, headers: { "content-type": "text/plain; charset=utf-8" } },
	);
}

function route(request: Request, nonce: string): Response | Promise<Response> {
	if (!env.DB || !env.BETTER_AUTH_SECRET) return notSetUp();
	const url = new URL(request.url);
	// Assistants call this with an access token and no cookie; it never reaches a page's handlers.
	if (isMcpRequest(url)) return handleMcpRequest(request);
	if (OAUTH_DISCOVERY.test(url.pathname)) return handleAuthRequest(request);
	return finishAnswer(handler.fetch(request, { context: { nonce } }));
}

/**
 * Sends what waits: Track reports, emails about what the scans found, and webhooks. Each is a job of
 * its own, so one that fails stops no other.
 */
async function deliver(scheduledTime: number) {
	// A wrong BETTER_AUTH_URL costs the links in mails and webhooks, and fails those two jobs; it no
	// longer stops every job after it (AGT-420).
	let origin: string | undefined;
	let originBroken = false;
	try {
		origin = env.BETTER_AUTH_URL ? new URL(env.BETTER_AUTH_URL).origin : undefined;
	} catch {
		originBroken = true;
		console.error("deliver: BETTER_AUTH_URL is not a URL");
	}
	// A sender that is not an address turns email off, which would pass for nothing to send.
	const senderBroken = !!env.EMAIL && !!env.EMAIL_FROM && !parseSender(env.EMAIL_FROM);
	const deps = {
		db,
		mailer: noticeMailer,
		credentialImpact: credentialImpactBinding(env as typeof env & CredentialImpactSettings),
		origin,
	};
	await runJob(db, "reports", async () => {
		const reports = await reportDue(db, env);
		if (reports.connections > 0) {
			const { connections, sent } = reports;
			console.log(`reports: ${JSON.stringify({ connections, sent })}`);
		}
		if (reports.failed > 0) console.error(`reports: ${reports.failed} could not be sent`);
		// A report that threw is our side's; Track refusing one is stored and shown (AGT-420).
		if (reports.failed > 0) return false;
		return reports.connections > 0 ? true : IDLE;
	});
	await runJob(db, "notifications", async () => {
		// Alerts go by the clock, not the schedule: a finding is told once it exists.
		const alerts = await sendAlerts(deps);
		const digests = await sendDigests(deps, scheduledTime);
		// Counts only: who was told, and about what, is the workspace's own business.
		if (alerts.sent > 0 || digests.sent > 0) {
			console.log(`notifications: ${JSON.stringify({ alerts, digests })}`);
		}
		const failed = alerts.failed + digests.failed;
		if (failed > 0) console.error(`notifications: ${failed} emails were not sent`);
		// One address the mail service refuses or suppresses is its owner's matter, shown to the
		// workspace; a failure on our side fails the job (AGT-420).
		if (originBroken || senderBroken || alerts.ours + digests.ours > 0) return false;
		return alerts.workspaces + digests.workspaces > 0 ? true : IDLE;
	});
	// After the emails, so that a slow receiver holds up none of them.
	await runJob(db, "webhooks", async () => {
		const webhooks = await deliverWebhooks({ db, settings: env, origin });
		// Counts only: the address and the findings are the workspace's own business.
		if (webhooks.sent + webhooks.failed > 0) console.log(`webhooks: ${JSON.stringify(webhooks)}`);
		const notices = await sendWebhookNotices(deps);
		if (notices.failed > 0) console.error(`webhooks: ${notices.failed} emails were not sent`);
		// A receiver that does not answer is its workspace's matter, not a failure of this job; a
		// call that threw, a delivery not written or a mail failing on our side is (AGT-420).
		if (originBroken || webhooks.unwritten > 0 || webhooks.broken > 0 || notices.ours > 0)
			return false;
		return webhooks.sent + webhooks.failed + notices.sent + notices.failed > 0 ? true : IDLE;
	});
}

/** Whether an earlier run ended inside a scan. */
async function aScanNeverFinished(now: number): Promise<boolean> {
	try {
		const row = await db.$client
			.prepare("SELECT 1 AS n FROM connection WHERE scan_started_at < ?1 LIMIT 1")
			.bind(now - SCAN_LEASE_MS)
			.first();
		return !!row;
	} catch {
		return false;
	}
}

export default {
	async fetch(request) {
		const url = new URL(request.url);
		// Public and without a session: job names and ages only.
		if (
			url.pathname === "/health/jobs" &&
			(request.method === "GET" || request.method === "HEAD")
		) {
			return jobsHealth(env.DB ? db : undefined);
		}
		const nonce = newNonce();
		const response = await route(request, nonce);
		// Vite's dev server adds inline scripts of its own for hot reload, which have no nonce.
		if (import.meta.env.DEV) return response;
		return withSecurityHeaders(request, response, { nonce, oidcIssuer: env.OIDC_ISSUER });
	},
	// Two Cron Triggers (wrangler.jsonc). Every hour, scans the connections whose time has come and
	// then sends pending Track reports, alerts and, on Monday at 08:00 UTC, the weekly summary.
	// Once a day, clears what is past its time and, after SECRETS_KEY changed, seals workspaces'
	// secrets again under it. Each job leaves a heartbeat, which GET /health/jobs answers from.
	async scheduled(controller) {
		const startedAt = Date.now();
		if (controller.cron === SCAN_CRON) {
			// A scan that ends the whole run would take what follows with it: send first then.
			if (await aScanNeverFinished(startedAt)) await deliver(controller.scheduledTime);
			await runJob(db, "scans", async () => {
				const scans = await scanDue({ db, settings: env });
				// Counts only: a connection's name or target is the workspace's own business.
				if (scans.scanned > 0) {
					const { scanned, failed } = scans;
					console.log(`scans: ${JSON.stringify({ scanned, failed })}`);
				}
				if (scans.ours > 0) console.error(`scans: ${scans.ours} failed on our side`);
				return scansWent(scans);
			});
			await runJob(db, "credential-impacts", async () => {
				const impacts = await scanCredentialImpactDue({ db, settings: env });
				if (impacts.scanned > 0) console.log(`credential impacts: ${JSON.stringify(impacts)}`);
				return impactsWent(impacts);
			});
			await deliver(controller.scheduledTime);
			return;
		}
		await runJob(db, "prune", () => pruneExpired(db));
		await runJob(db, "secrets", async () => {
			const secrets = await resealSecrets(db, env, startedAt);
			// No usable SECRETS_KEY: nothing to do without secrets, a failure with them (AGT-420).
			if (!secrets) return !(await anySealed(db));
			(secrets.unopened > 0 ? console.error : console.log)(
				`secrets: primary=${secrets.primary} previous=${secrets.previous ?? "none"} resealed=${secrets.resealed} unopened=${secrets.unopened} left=${secrets.left} settled=${secrets.settled}`,
			);
			return secrets.unopened === 0;
		});
		await runJob(db, "track-cleanup", () => sweepConnect());
	},
} satisfies ExportedHandler<Cloudflare.Env>;
