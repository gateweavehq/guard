import { env } from "cloudflare:workers";
import * as v from "valibot";
import { isAdminRole } from "../../lib/roles";
import { WebhookAction } from "../../lib/webhook-input";
import type { WebhookView } from "../../lib/webhook-schemas";
import { currentMember } from "../access";
import { db } from "../auth";
import { appOrigin } from "../origin";
import { isSealer, sealerFor } from "../secrets";
import { refusedAddress } from "./address";
import { secretPlace } from "./deliver";
import { newSecret, post } from "./send";

function answer(body: unknown, status = 200): Response {
	return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

const refuse = (error: string, status: number) => answer({ ok: false, error }, status);
/** The same whether the workspace doesn't exist or the caller isn't in it. */
const notFound = () => refuse("Not found", 404);
const adminsOnly = () => refuse("Only an owner or admin can do that.", 403);

/** The workspace's webhook, without its secret. Null for anyone but an owner or admin. */
export async function viewWebhook(slug: string): Promise<WebhookView | null> {
	const member = await currentMember(slug);
	if (!member || !isAdminRole(member.membership.role)) return null;
	const { workspaceId } = member.membership;
	const [hook, last, givenUp, waiting] = await Promise.all([
		db.$client
			.prepare("SELECT url FROM finding_webhook WHERE organization_id = ?1")
			.bind(workspaceId)
			.first<{ url: string }>(),
		db.$client
			.prepare(
				`SELECT status, response_status, updated_at FROM webhook_delivery
				WHERE organization_id = ?1 AND attempts > 0 ORDER BY updated_at DESC, id LIMIT 1`,
			)
			.bind(workspaceId)
			.first<{
				status: "pending" | "delivered" | "failed";
				response_status: number | null;
				updated_at: number;
			}>(),
		db.$client
			.prepare(
				"SELECT COUNT(*) AS n FROM webhook_delivery WHERE organization_id = ?1 AND status = 'failed'",
			)
			.bind(workspaceId)
			.first<{ n: number }>(),
		db.$client
			.prepare(
				"SELECT COUNT(*) AS n FROM webhook_delivery WHERE organization_id = ?1 AND status = 'pending'",
			)
			.bind(workspaceId)
			.first<{ n: number }>(),
	]);
	return {
		url: hook?.url ?? null,
		last: last
			? { status: last.status, responseStatus: last.response_status, at: last.updated_at }
			: null,
		givenUp: givenUp?.n ?? 0,
		waiting: waiting?.n ?? 0,
	};
}

export async function readWebhook(slug: string): Promise<Response> {
	const member = await currentMember(slug);
	if (!member) return notFound();
	const view = await viewWebhook(slug);
	return view ? answer({ ok: true, ...view }) : adminsOnly();
}

/** Adds, tests, re-keys or removes the address. A new secret is in this answer and nowhere else. */
export async function changeWebhook(request: Request, slug: string): Promise<Response> {
	if (request.headers.get("origin") !== appOrigin()) return refuse("Not allowed from there", 403);
	const member = await currentMember(slug);
	if (!member) return notFound();
	const { role, workspaceId } = member.membership;
	if (!isAdminRole(role)) return adminsOnly();
	const parsed = v.safeParse(WebhookAction, await request.json().catch(() => null));
	if (!parsed.success) return refuse("That isn't a change we know.", 400);
	const change = parsed.output;

	if (change.action === "remove") {
		await db.$client
			.prepare("DELETE FROM finding_webhook WHERE organization_id = ?1")
			.bind(workspaceId)
			.run();
		return answer({ ok: true });
	}
	const sealer = await sealerFor(env, workspaceId);
	if (!isSealer(sealer)) return refuse(sealer.unavailable, 503);

	if (change.action === "add") {
		const address = change.url.trim();
		const refused = refusedAddress(address, appOrigin());
		if (refused) return refuse(refused, 400);
		const secret = newSecret();
		const added = await db.$client
			.prepare(
				`INSERT INTO finding_webhook (organization_id, url, secret_sealed, created_at)
				VALUES (?1, ?2, ?3, ?4) ON CONFLICT (organization_id) DO NOTHING`,
			)
			.bind(workspaceId, address, await sealer.seal(secretPlace(workspaceId), secret), Date.now())
			.run();
		if (added.meta.changes === 0) {
			return refuse("This workspace has an address already. Remove it first.", 409);
		}
		return answer({ ok: true, secret });
	}

	const hook = await db.$client
		.prepare("SELECT url, secret_sealed FROM finding_webhook WHERE organization_id = ?1")
		.bind(workspaceId)
		.first<{ url: string; secret_sealed: string }>();
	if (!hook) return refuse("Add an address first.", 409);

	if (change.action === "rotate") {
		const secret = newSecret();
		await db.$client
			.prepare("UPDATE finding_webhook SET secret_sealed = ?2 WHERE organization_id = ?1")
			.bind(workspaceId, await sealer.seal(secretPlace(workspaceId), secret))
			.run();
		return answer({ ok: true, secret });
	}

	const refused = refusedAddress(hook.url, appOrigin());
	if (refused) return refuse(refused, 400);
	let secret: string;
	try {
		secret = await sealer.open(secretPlace(workspaceId), hook.secret_sealed);
	} catch {
		return refuse("The signing secret can't be opened. Make a new one.", 409);
	}
	const answered = await post(
		hook.url,
		secret,
		crypto.randomUUID(),
		JSON.stringify({
			type: "webhook.test",
			timestamp: new Date().toISOString(),
			data: { workspace: { id: workspaceId, slug } },
		}),
	);
	if (answered.ok) return answer({ ok: true });
	return refuse(
		answered.status === null
			? "The receiver did not answer."
			: `The receiver answered ${answered.status}.`,
		502,
	);
}
