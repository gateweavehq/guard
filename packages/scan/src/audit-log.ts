import * as v from "valibot";
import { CLOUDFLARE_API, isAccountId } from "./cloudflare";
import { UpstreamError } from "./errors";
import { apiBase, type FetchOptions, readJson, send } from "./http";

// What changed in an account, from Cloudflare's audit logs (v2), read with Account › Audit Logs ›
// Read, an optional permission. Only GET, only actions that changed something and succeeded.
//
// An entry also says who did it (email, address, token and account names) and what was sent and
// answered (`raw`, `resource.request`, `resource.response`), where a body can carry a secret. None
// of that is kept: the schema below names what is read, the rest is dropped here, and the two bodies
// are turned into a few yes-or-no facts and then dropped with it.

/** Entries asked for at a time. */
export const AUDIT_PAGE_SIZE = 100;
/** Pages one scan reads of one account; what is left waits for the next run. */
export const MAX_AUDIT_PAGES = 5;

const word = v.fallback(v.nullish(v.pipe(v.string(), v.maxLength(128))), null);

/** One body as the facts read from it, never itself. */
const facts = v.fallback(
	v.nullish(
		v.object({
			proxied: v.fallback(v.optional(v.boolean()), undefined),
			enabled: v.fallback(v.optional(v.boolean()), undefined),
			// An SSL mode or a minimum TLS version; anything longer is something else, and not kept.
			value: v.fallback(v.optional(v.pipe(v.string(), v.maxLength(16))), undefined),
		}),
	),
	null,
);

/** One entry as it crosses the boundary. Exported for the test that holds it to these keys. */
export const auditRecord = v.object({
	id: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
	action: v.object({ type: word, result: word, time: v.string() }),
	resource: v.fallback(
		v.nullish(v.object({ id: word, product: word, type: word, request: facts, response: facts })),
		null,
	),
	zone: v.fallback(v.nullish(v.object({ id: word })), null),
	actor: v.fallback(v.nullish(v.object({ type: word, context: word, token_id: word })), null),
});

const auditResponse = v.object({
	success: v.literal(true),
	result: v.array(v.unknown()),
	result_info: v.nullish(
		v.object({
			cursor: v.nullish(v.string()),
			cursors: v.nullish(v.object({ after: v.nullish(v.string()) })),
		}),
	),
});

export type ChangeAction = "create" | "update" | "delete";

/** One change to the account, with nothing that says who or what was sent. */
export interface AccountChange {
	readonly id: string;
	readonly action: ChangeAction;
	readonly time: number;
	readonly product: string;
	readonly resourceType: string;
	readonly resourceId: string | null;
	readonly zoneId: string | null;
	readonly actorType: string | null;
	readonly actorContext: string | null;
	/** An API token's id, never its name. */
	readonly tokenId: string | null;
	/** The change set a DNS record's proxy off. */
	readonly unproxied: boolean;
	/** The change switched something off (`enabled: false`). */
	readonly disabled: boolean;
	/** The new SSL mode or minimum TLS version is a weak one. */
	readonly weakTls: boolean;
}

const WEAK_TLS = new Set(["off", "flexible", "1.0", "1.1"]);

/** Null for an entry that is not a successful change, or that cannot be read. */
function changeOf(raw: unknown): AccountChange | null {
	const parsed = v.safeParse(auditRecord, raw);
	if (!parsed.success) return null;
	const { id, action, resource, zone, actor } = parsed.output;
	const type = action.type?.toLowerCase();
	if (type !== "create" && type !== "update" && type !== "delete") return null;
	if (action.result?.toLowerCase() === "failure") return null;
	const time = Date.parse(action.time);
	if (!Number.isFinite(time)) return null;
	const bodies = [resource?.request, resource?.response];
	const sent = (test: (body: NonNullable<(typeof bodies)[number]>) => boolean) =>
		bodies.some((body) => body != null && test(body));
	return {
		id,
		action: type,
		time,
		product: resource?.product ?? "other",
		resourceType: resource?.type ?? "other",
		resourceId: resource?.id ?? null,
		zoneId: zone?.id ?? null,
		actorType: actor?.type ?? null,
		actorContext: actor?.context ?? null,
		tokenId: actor?.token_id ?? null,
		unproxied: sent((body) => body.proxied === false),
		disabled: sent((body) => body.enabled === false),
		weakTls: sent((body) => body.value !== undefined && WEAK_TLS.has(body.value)),
	};
}

export interface AccountChanges {
	/** Oldest first. */
	readonly changes: readonly AccountChange[];
	/** There is more than one scan reads: the rest waits. */
	readonly behind: boolean;
}

/** The account's changes from `since` to `before`, oldest first, up to the cap. */
export async function listAccountChanges(
	account: { readonly accountId: string; readonly token: string },
	window: { readonly since: number; readonly before: number },
	options: FetchOptions = {},
): Promise<AccountChanges> {
	if (!isAccountId(account.accountId)) {
		throw new UpstreamError("cloudflare", "not_found", "That is not a Cloudflare account id");
	}
	const changes: AccountChange[] = [];
	let cursor: string | null = null;
	for (let page = 1; page <= MAX_AUDIT_PAGES; page++) {
		const url = new URL(
			`${apiBase(options, "cloudflare", CLOUDFLARE_API)}/accounts/${account.accountId}/logs/audit`,
		);
		url.searchParams.set("since", new Date(window.since).toISOString());
		url.searchParams.set("before", new Date(window.before).toISOString());
		url.searchParams.set("direction", "asc");
		url.searchParams.set("limit", String(AUDIT_PAGE_SIZE));
		url.searchParams.set("action_type.not", "view");
		url.searchParams.set("action_result.not", "failure");
		if (cursor !== null) url.searchParams.set("cursor", cursor);
		const response = await send(
			"cloudflare",
			url.href,
			{ headers: { Authorization: `Bearer ${account.token}`, Accept: "application/json" } },
			options,
		);
		const body = await readJson("cloudflare", response, auditResponse);
		for (const item of body.result) {
			const change = changeOf(item);
			if (change) changes.push(change);
		}
		cursor = body.result_info?.cursor || body.result_info?.cursors?.after || null;
		if (cursor === null || body.result.length === 0) return { changes, behind: false };
	}
	return { changes, behind: true };
}
