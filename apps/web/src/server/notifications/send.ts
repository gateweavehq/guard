import { notChecked, type ScanState } from "../../lib/not-checked";
import type { CredentialImpactBinding } from "../connections/credential-impact-settings";
import type { Database } from "../db";
import type { Mailer } from "../email/mailer";
import type { Message } from "../email/templates";
import { toRole } from "../workspaces";
import {
	claimImpactNotices,
	type DeliveryOutcome,
	impactDeliveryError,
	impactWorkspace,
	noticeKey,
	sendableImpactNotices,
	settleImpactDelivery,
} from "./credential-impact";
import {
	alertEmail,
	digestEmail,
	type Told,
	type ToldChange,
	type Unchecked,
	webhookGivenUpEmail,
} from "./emails";
import {
	ALERT_CHANGES,
	ALERT_EVERY_MS,
	ALERT_STALE_MS,
	type DigestNumbers,
	digestDays,
	digestIsDue,
	digestSince,
	emailIsOn,
	isoWeek,
	trafficTotals,
} from "./rules";
import { KINDS, type Kind, unsubscribeToken } from "./unsubscribe";

export interface NotifyDeps {
	db: Database;
	/** Undefined when email is not set up, which leaves everything as it is. */
	mailer: Mailer | undefined;
	/** The app's public origin, which links need. Undefined when the deployment has not set one. */
	origin: string | undefined;
	credentialImpact?: CredentialImpactBinding | null;
}

/** Workspaces one run handles. The rest wait for the next hour: each is a few queries and sends. */
const WORKSPACES_PER_RUN = 200;

/**
 * Weekly summaries one run makes. Each asks D1 about ten times, of the 1,000 queries an invocation
 * has for all of the hourly run. The rest go with the next hours' runs of the same Monday.
 */
export const DIGESTS_PER_RUN = 20;

/** Findings that make an alert: open, not dismissed, serious, raised since they were last told. */
const PENDING = `source <> 'credential-incident' AND resolved_at IS NULL AND dismissed_at IS NULL AND severity IN ('critical', 'high')
	AND (notified_at IS NULL OR notified_at < raised_at)`;

/**
 * Account changes still to be told: of the emailed kinds, made after the account's first read,
 * which is history, and not yet told through another connection of the workspace that read the same
 * entry. The kinds are the code's own words, not values from anyone.
 */
const PENDING_CHANGES = `notified_at IS NULL
	AND kind IN (${ALERT_CHANGES.map((kind) => `'${kind}'`).join(", ")})
	AND happened_at > (SELECT changes_alert_after FROM connection WHERE id = account_change.connection_id)
	AND NOT EXISTS (SELECT 1 FROM account_change AS told
		WHERE told.connection_id IN (SELECT id FROM connection WHERE organization_id = account_change.organization_id)
			AND told.entry_id = account_change.entry_id AND told.notified_at IS NOT NULL)`;

interface Recipient {
	userId: string;
	email: string;
}

interface Workspace {
	id: string;
	slug: string;
	name: string;
}

/**
 * The members of a workspace who get this kind of email: their switch, else their role's default.
 * Only verified addresses, as for credential-impact notices: where sign-up is open, someone could
 * otherwise join with another person's address and have Guard mail them.
 */
async function recipientsOf(db: Database, workspaceId: string, kind: Kind): Promise<Recipient[]> {
	const { results } = await db.$client
		.prepare(
			`SELECT u.id AS user_id, u.email, m.role, p.${KINDS[kind]} AS choice
			FROM member m
			JOIN user u ON u.id = m.user_id
			LEFT JOIN notification_preference p
				ON p.organization_id = m.organization_id AND p.user_id = m.user_id
			WHERE m.organization_id = ?1 AND u.email_verified = 1 ORDER BY m.created_at, u.id`,
		)
		.bind(workspaceId)
		.all<{ user_id: string; email: string; role: string; choice: number | null }>();
	return results
		.filter((row) => emailIsOn(row.choice, toRole(row.role)))
		.map((row) => ({ userId: row.user_id, email: row.email }));
}

type Links = Parameters<typeof alertEmail>[0]["links"];

/** The links and headers for one recipient's email. */
async function linksFor(
	{ origin }: NotifyDeps,
	kind: Kind,
	workspace: Workspace,
	userId: string,
): Promise<{ links: Links; headers: Record<string, string> | undefined }> {
	if (!origin) return { links: {}, headers: undefined };
	const unsubscribe = `${origin}/api/unsubscribe/${await unsubscribeToken(kind, workspace.id, userId)}`;
	return {
		links: {
			open: `${origin}/${encodeURIComponent(workspace.slug)}/findings`,
			connections: `${origin}/${encodeURIComponent(workspace.slug)}/connections`,
			unsubscribe,
		},
		// Email Service accepts these only with an HTTPS link, which a local server does not have.
		headers: unsubscribe.startsWith("https:")
			? {
					"List-Unsubscribe": `<${unsubscribe}>`,
					"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
				}
			: undefined,
	};
}

/**
 * What came of the sends of one message. `refused` are those that certainly did not go and may go
 * later; a suppressed address never will, and a reply that got lost may follow an accepted mail.
 */
interface Sent {
	sent: number;
	failed: number;
	refused: number;
	unknown: number;
	/**
	 * Failures on our side (AGT-420): a message not built, an answer that was lost or a refusal that
	 * is not about the address. One address the mail service refuses or suppresses is not among them.
	 */
	ours: number;
}

/** Nobody has it, nobody may have it, and another try could work. */
const nobodyTookIt = (result: Sent) =>
	result.sent === 0 && result.unknown === 0 && result.refused > 0;

const codeOf = (error: unknown) =>
	error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "";

function countFailure(result: Sent, error: unknown) {
	result.failed++;
	const code = codeOf(error);
	if (!code.startsWith("E_RECIPIENT_")) result.ours++;
	if (code === "E_RECIPIENT_SUPPRESSED") return;
	// Email Service names what it refused. Anything else may have gone out.
	if (code.startsWith("E_") && code !== "E_INTERNAL_SERVER_ERROR") result.refused++;
	else result.unknown++;
}

/** Sends to each recipient in turn; one that fails does not stop the rest. */
async function sendTo(
	deps: NotifyDeps,
	kind: Kind,
	workspace: Workspace,
	recipients: Recipient[],
	build: (links: Links, recipient: Recipient) => Message | undefined | Promise<Message | undefined>,
	settle?: (recipient: Recipient, outcome: DeliveryOutcome) => Promise<void>,
): Promise<Sent> {
	const result: Sent = { sent: 0, failed: 0, refused: 0, unknown: 0, ours: 0 };
	for (const recipient of recipients) {
		let outcome: DeliveryOutcome = "failed";
		try {
			const { links, headers } = await linksFor(deps, kind, workspace, recipient.userId);
			const message = await build(links, recipient);
			if (message) {
				outcome = "ambiguous";
				const answer = await deps.mailer?.send({
					to: recipient.email,
					...message,
					...(headers && { headers }),
				});
				outcome = answer === "suppressed" ? "failed" : "accepted";
				if (outcome === "accepted") result.sent++;
				// Over the address's allowance: nothing left, and it may go later.
				else result.refused++;
			}
		} catch (error) {
			// No address or provider error body belongs in the status or logs.
			if (outcome === "ambiguous") {
				outcome = impactDeliveryError(error);
				countFailure(result, error);
			} else {
				// The message was not built, so nothing left.
				result.failed++;
				result.refused++;
				result.ours++;
			}
		}
		try {
			await settle?.(recipient, outcome);
		} catch {
			console.error("Credential impact delivery status could not be recorded");
			result.ours++;
		}
	}
	return result;
}

function workspaceOf(db: Database, id: string): Promise<Workspace | null> {
	return db.$client
		.prepare("SELECT id, slug, name FROM organization WHERE id = ?1")
		.bind(id)
		.first<Workspace>();
}

/**
 * Emails the members who have it on about findings that are new and critical or high, and about
 * the account changes that matter (`ALERT_CHANGES`): one email per workspace, at most one an hour.
 * What comes in between waits and goes in the next. The hourly run
 * calls this after the scans, so a finding from "Scan now" is told by the next hour at the latest.
 * A finding or a change is settled when its email is claimed: an alert that arrives twice is worse
 * than one that does not. Only when the mail certainly reached nobody is the claim given back, and
 * the next hour tells it again, in one mail with whatever else waits.
 */
export async function sendAlerts(
	deps: NotifyDeps,
	now = Date.now(),
): Promise<{ workspaces: number; sent: number; failed: number; ours: number }> {
	const { db, mailer } = deps;
	if (!mailer) return { workspaces: 0, sent: 0, failed: 0, ours: 0 };
	const stale = now - ALERT_STALE_MS;
	const { results } = await db.$client
		.prepare(
			`SELECT DISTINCT organization_id FROM finding WHERE ${PENDING} AND raised_at > ?1
			ORDER BY organization_id LIMIT ${WORKSPACES_PER_RUN}`,
		)
		.bind(stale)
		.all<{ organization_id: string }>();
	const { results: changed } = await db.$client
		.prepare(
			`SELECT DISTINCT organization_id FROM account_change WHERE ${PENDING_CHANGES}
			AND happened_at > ?1 ORDER BY organization_id LIMIT ${WORKSPACES_PER_RUN}`,
		)
		.bind(stale)
		.all<{ organization_id: string }>();
	let impactId: string | undefined;
	// Credential impacts that could not be read or claimed: our side, so the job fails (AGT-420).
	let ours = 0;
	if (deps.credentialImpact) {
		try {
			impactId = await impactWorkspace(db, deps.credentialImpact, now);
		} catch {
			console.error("Credential impact alert eligibility could not be read");
			ours++;
		}
	}
	const candidates = new Set([...results, ...changed].map((row) => row.organization_id));
	if (impactId) candidates.add(impactId);
	let workspaces = 0;
	let sent = 0;
	let failed = 0;
	// The claim carries this run's time, so only what this run claimed is given back.
	const giveBack = (id: string) =>
		db.$client.batch([
			db.$client
				.prepare(
					"UPDATE finding SET notified_at = NULL WHERE organization_id = ?1 AND notified_at = ?2",
				)
				.bind(id, now),
			db.$client
				.prepare(
					"UPDATE account_change SET notified_at = NULL WHERE organization_id = ?1 AND notified_at = ?2",
				)
				.bind(id, now),
			db.$client
				.prepare(
					"DELETE FROM notification_log WHERE organization_id = ?1 AND kind = 'alert' AND sent_at = ?2",
				)
				.bind(id, now),
		]);
	for (const id of candidates) {
		// Until a mail is tried, a failure gives the claim back, so that the next run tells it.
		let sending = false;
		try {
			// The slot comes first, in one statement, so that two runs at once cannot both take it.
			const slot = await db.$client
				.prepare(
					`INSERT INTO notification_log (organization_id, kind, period, sent_at)
					SELECT ?1, 'alert', ?2, ?3 WHERE NOT EXISTS (
						SELECT 1 FROM notification_log WHERE organization_id = ?1 AND kind = 'alert' AND sent_at > ?4
					)`,
				)
				.bind(id, crypto.randomUUID(), now, now - ALERT_EVERY_MS)
				.run();
			if (slot.meta.changes === 0) continue;
			const { results: told } = await db.$client
				.prepare(
					`UPDATE finding SET notified_at = ?3 WHERE organization_id = ?1 AND ${PENDING} AND raised_at > ?2
					RETURNING severity, title, subject, connection_id`,
				)
				.bind(id, stale, now)
				.all<{ severity: string; title: string; subject: string; connection_id: string }>();
			const { results: claimed } = await db.$client
				.prepare(
					`UPDATE account_change SET notified_at = ?3
					WHERE organization_id = ?1 AND ${PENDING_CHANGES} AND happened_at > ?2
					RETURNING entry_id, kind, product, happened_at`,
				)
				.bind(id, stale, now)
				.all<{
					entry_id: string;
					kind: ToldChange["kind"];
					product: string;
					happened_at: number;
				}>();
			// Two connections of one account read the same entry: it is one change.
			const changes: ToldChange[] = [...new Map(claimed.map((row) => [row.entry_id, row])).values()]
				.map((row) => ({ kind: row.kind, product: row.product, at: row.happened_at }))
				.sort((a, b) => b.at - a.at);
			const workspace = await workspaceOf(db, id);
			if (!workspace || (told.length === 0 && changes.length === 0 && id !== impactId)) continue;
			const { results: connections } = await db.$client
				.prepare("SELECT id, name FROM connection WHERE organization_id = ?1")
				.bind(id)
				.all<{ id: string; name: string }>();
			const names = new Map(connections.map((one) => [one.id, one.name]));
			const findings: Told[] = told
				.map((row) => ({
					severity: row.severity,
					title: row.title,
					subject: row.subject,
					connection: names.get(row.connection_id) ?? "",
				}))
				.sort((a, b) => Number(a.severity !== "critical") - Number(b.severity !== "critical"));
			const eligible = await recipientsOf(db, id, "alert");
			const recipients = Array.from(new Map(eligible.map((one) => [one.userId, one])).values());
			const impact =
				id === impactId && deps.credentialImpact
					? await claimImpactNotices(
							db,
							deps.credentialImpact,
							recipients.map(({ userId }) => userId),
							now,
						).catch(() => {
							console.error("Credential impact alerts could not be claimed");
							ours++;
							return undefined;
						})
					: undefined;
			if (!findings.length && !changes.length && !impact?.notices.length) continue;
			const byRecipient = new Map<string, Set<string>>();
			for (const row of impact?.claims ?? []) {
				const selected = byRecipient.get(row.recipient_user_id) ?? new Set<string>();
				selected.add(noticeKey(row));
				byRecipient.set(row.recipient_user_id, selected);
			}
			const noticesFor = (userId: string) => {
				const selected = byRecipient.get(userId);
				return impact?.notices.filter((entry) => selected?.has(noticeKey(entry))) ?? [];
			};
			const sendable = new Map<string, Set<string>>();
			workspaces++;
			sending = true;
			const outcome = await sendTo(
				deps,
				"alert",
				workspace,
				recipients,
				async (links, recipient) => {
					const noticed = noticesFor(recipient.userId);
					const allowed =
						impact?.bindingId && deps.credentialImpact && noticed.length
							? await sendableImpactNotices(
									db,
									deps.credentialImpact,
									impact.bindingId,
									recipient,
									noticed,
								)
							: new Set<string>();
					sendable.set(recipient.userId, allowed);
					const shown = [
						...noticed.filter((item) => allowed.has(noticeKey(item))).map(({ finding }) => finding),
						...findings,
					];
					return shown.length || changes.length
						? alertEmail({ workspace: workspace.name, findings: shown, changes, links })
						: undefined;
				},
				async ({ userId }, outcome) => {
					const noticed = noticesFor(userId);
					if (!noticed.length) return;
					const allowed = sendable.get(userId);
					const attempted = noticed.filter((item) => allowed?.has(noticeKey(item)));
					const withheld = noticed.filter((item) => !allowed?.has(noticeKey(item)));
					if (attempted.length) await settleImpactDelivery(db, id, userId, attempted, now, outcome);
					if (withheld.length) await settleImpactDelivery(db, id, userId, withheld, now, "failed");
				},
			);
			sent += outcome.sent;
			failed += outcome.failed;
			ours += outcome.ours;
			if (nobodyTookIt(outcome)) await giveBack(id);
		} catch (error) {
			ours++;
			console.error(
				`notifications: alert ${error instanceof Error ? error.name : "failure"} workspace ${id}`,
			);
			if (!sending) {
				await giveBack(id).catch(() => {
					console.error(`notifications: claim not given back, workspace ${id}`);
				});
			}
		}
	}
	return { workspaces, sent, failed, ours };
}

/** The week's numbers for one workspace. */
export async function digestNumbers(
	db: Database,
	workspaceId: string,
	time: number,
): Promise<{ numbers: DigestNumbers; newest: Told[]; unchecked: Unchecked[] }> {
	const since = digestSince(time);
	const { first, last } = digestDays(time);
	const open = "organization_id = ?1 AND resolved_at IS NULL AND dismissed_at IS NULL";
	const [bySeverity, raised, resolved, actions, zones, newest, connections] = await Promise.all([
		db.$client
			.prepare(`SELECT severity, COUNT(*) AS n FROM finding WHERE ${open} GROUP BY severity`)
			.bind(workspaceId)
			.all<{ severity: string; n: number }>(),
		db.$client
			.prepare(`SELECT COUNT(*) AS n FROM finding WHERE ${open} AND raised_at > ?2`)
			.bind(workspaceId, since)
			.first<{ n: number }>(),
		db.$client
			.prepare(
				`SELECT COUNT(*) AS n FROM finding
				WHERE organization_id = ?1 AND dismissed_at IS NULL AND resolved_at > ?2
					AND resolved_at > first_seen_at`,
			)
			.bind(workspaceId, since)
			.first<{ n: number }>(),
		db.$client
			.prepare(
				`SELECT action, SUM(count) AS count FROM traffic_count
				WHERE organization_id = ?1 AND dimension = 'action' AND day >= ?2 AND day <= ?3
				GROUP BY action`,
			)
			.bind(workspaceId, first, last)
			.all<{ action: string; count: number }>(),
		db.$client
			.prepare(
				"SELECT COUNT(*) AS n FROM traffic_zone WHERE organization_id = ?1 AND last_day >= ?2",
			)
			.bind(workspaceId, last)
			.first<{ n: number }>(),
		db.$client
			.prepare(
				`SELECT f.severity, f.title, f.subject, c.name AS connection
				FROM finding f JOIN connection c ON c.id = f.connection_id
				WHERE f.organization_id = ?1 AND f.resolved_at IS NULL AND f.dismissed_at IS NULL
					AND f.source <> 'credential-incident' AND f.raised_at > ?2
				ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'moderate' THEN 2
					WHEN 'low' THEN 3 ELSE 4 END, f.raised_at DESC, f.id LIMIT 5`,
			)
			.bind(workspaceId, since)
			.all<Told>(),
		db.$client
			.prepare(
				`SELECT name, last_scan_outcome AS lastScanOutcome, traffic_outcome AS trafficOutcome,
					tokens_outcome AS tokensOutcome, dnssec_outcome AS dnssecOutcome,
					lockfiles_outcome AS lockfilesOutcome, changes_outcome AS changesOutcome
				FROM connection WHERE organization_id = ?1 ORDER BY name, id`,
			)
			.bind(workspaceId)
			.all<ScanState & { name: string }>(),
	]);
	return {
		numbers: {
			open: Object.fromEntries(bySeverity.results.map((row) => [row.severity, row.n])),
			raised: raised?.n ?? 0,
			resolved: resolved?.n ?? 0,
			traffic: trafficTotals(actions.results, zones?.n ?? 0),
		},
		newest: newest.results,
		unchecked: connections.results
			.map((row) => ({ connection: row.name, parts: notChecked(row) }))
			.filter((one) => one.parts.length > 0),
	};
}

/**
 * The Monday summary, from any hourly run on Monday from 08:00 UTC: once per workspace per ISO week,
 * which a row keyed by both guarantees however often the run repeats, and which lets a later run
 * that day send what a missed one did not. A workspace with no connection has
 * nothing to summarize and is skipped, as is any run at another time.
 */
export async function sendDigests(
	deps: NotifyDeps,
	time = Date.now(),
): Promise<{ workspaces: number; sent: number; failed: number; ours: number }> {
	const { db, mailer } = deps;
	if (!mailer || !digestIsDue(time)) return { workspaces: 0, sent: 0, failed: 0, ours: 0 };
	const week = isoWeek(time);
	const { results: waiting } = await db.$client
		.prepare(
			`SELECT DISTINCT organization_id FROM connection WHERE NOT EXISTS (
				SELECT 1 FROM notification_log WHERE notification_log.organization_id = connection.organization_id
					AND kind = 'digest' AND period = ?1
			) ORDER BY organization_id`,
		)
		.bind(week)
		.all<{ organization_id: string }>();
	// Each hour starts further on, so that summaries given back (nobody took them) cannot keep the
	// same places and hold up those behind.
	const from =
		waiting.length > DIGESTS_PER_RUN
			? (new Date(time).getUTCHours() * DIGESTS_PER_RUN) % waiting.length
			: 0;
	const results = [...waiting.slice(from), ...waiting.slice(0, from)].slice(0, DIGESTS_PER_RUN);
	if (waiting.length > results.length) {
		console.warn(`digests: ${waiting.length} were waiting, ${results.length} were taken`);
	}
	let workspaces = 0;
	let sent = 0;
	let failed = 0;
	let ours = 0;
	const release = (id: string) =>
		db.$client
			.prepare(
				"DELETE FROM notification_log WHERE organization_id = ?1 AND kind = 'digest' AND period = ?2",
			)
			.bind(id, week)
			.run();
	for (const { organization_id: id } of results) {
		const claim = await db.$client
			.prepare(
				`INSERT OR IGNORE INTO notification_log (organization_id, kind, period, sent_at)
				VALUES (?1, 'digest', ?2, ?3)`,
			)
			.bind(id, week, time)
			.run();
		if (claim.meta.changes === 0) continue;
		try {
			const workspace = await workspaceOf(db, id);
			if (!workspace) continue;
			const recipients = await recipientsOf(db, id, "digest");
			if (recipients.length === 0) continue;
			const { numbers, newest, unchecked } = await digestNumbers(db, id, time);
			workspaces++;
			const outcome = await sendTo(deps, "digest", workspace, recipients, (links) =>
				digestEmail({ workspace: workspace.name, numbers, newest, unchecked, links }),
			);
			sent += outcome.sent;
			failed += outcome.failed;
			ours += outcome.ours;
			if (nobodyTookIt(outcome)) await release(id);
		} catch (error) {
			// Nothing was sent (`sendTo` throws nothing), so the week is not taken. The others go on.
			console.error(`digests: ${error instanceof Error ? error.name : "failure"}`);
			ours++;
			await release(id).catch(() => undefined);
		}
	}
	return { workspaces, sent, failed, ours };
}

/**
 * Mails a workspace's owners, once, that calls to its webhook address were given up. One that
 * certainly reached nobody is tried again the next hour, and so is a workspace none of whose owners
 * has a verified address yet.
 */
export async function sendWebhookNotices(
	deps: NotifyDeps,
	now = Date.now(),
): Promise<{ sent: number; failed: number; ours: number }> {
	const { db, mailer, origin } = deps;
	const total = { sent: 0, failed: 0, ours: 0 };
	if (!mailer) return total;
	const { results } = await db.$client
		.prepare(
			`SELECT organization_id FROM finding_webhook
			WHERE gave_up_at IS NOT NULL AND owners_told_at IS NULL
			ORDER BY organization_id LIMIT ${WORKSPACES_PER_RUN}`,
		)
		.all<{ organization_id: string }>();
	for (const { organization_id: id } of results) {
		const workspace = await workspaceOf(db, id);
		if (!workspace) continue;
		const { results: owners } = await db.$client
			.prepare(
				`SELECT u.id AS userId, u.email, m.role FROM member m JOIN user u ON u.id = m.user_id
				WHERE m.organization_id = ?1 AND u.email_verified = 1 ORDER BY m.created_at, u.id`,
			)
			.bind(id)
			.all<Recipient & { role: string }>();
		const recipients = owners.filter((one) => toRole(one.role) === "owner");
		if (recipients.length === 0) continue;
		const claimed = await db.$client
			.prepare(
				"UPDATE finding_webhook SET owners_told_at = ?2 WHERE organization_id = ?1 AND owners_told_at IS NULL",
			)
			.bind(id, now)
			.run();
		if (claimed.meta.changes === 0) continue;
		const message = webhookGivenUpEmail({
			workspace: workspace.name,
			settings: origin && `${origin}/${encodeURIComponent(workspace.slug)}/settings/notifications`,
		});
		const outcome: Sent = { sent: 0, failed: 0, refused: 0, unknown: 0, ours: 0 };
		for (const owner of recipients) {
			try {
				const answer = await mailer.send({ to: owner.email, ...message });
				if (answer === "suppressed") outcome.refused++;
				else outcome.sent++;
			} catch (error) {
				countFailure(outcome, error);
			}
		}
		total.sent += outcome.sent;
		total.failed += outcome.failed;
		total.ours += outcome.ours;
		if (nobodyTookIt(outcome)) {
			await db.$client
				.prepare("UPDATE finding_webhook SET owners_told_at = NULL WHERE organization_id = ?1")
				.bind(id)
				.run();
		}
	}
	return total;
}
