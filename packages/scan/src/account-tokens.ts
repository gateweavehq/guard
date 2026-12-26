import * as v from "valibot";
import { CLOUDFLARE_API, isAccountId } from "./cloudflare";
import { UpstreamError } from "./errors";
import { apiBase, type FetchOptions, readJson, send } from "./http";
import { nonNegativeInteger, offsetTimestamp, positiveInteger } from "./validation";

// The account's own API tokens, read for what they say about their lifetime: one that never
// expires, or one nobody has used in months, is a key that outlives its purpose. Guard reads them
// with Account › Account API Tokens › Read, an optional permission; without it this list is not
// read and nothing is said about the account's tokens.
//
// A token's record also carries its name, which a person wrote and may say what the token is for,
// what it may do (`policies`), from where (`condition`, IP lists), who made it
// (`creator_email_at_creation`) and the first and last characters of its value (`token_prefix`,
// `token_suffix`). None of it is needed to say a token never expires, and all of it is left out of
// the schema below, so it is stripped here and never reaches the Worker. A token is named by its id.
// User tokens are not in this list: an account token cannot read them.

/** The API's ceiling on `per_page` for this list. */
const PER_PAGE = 50;
/** Five thousand tokens is far past any real account; stopping keeps a bad answer from looping. */
const MAX_PAGES = 100;

export interface AccountToken {
	readonly id: string;
	readonly status: "active" | "disabled" | "expired";
	/** When it was made, or null when Cloudflare did not say. */
	readonly issuedOn: string | null;
	/** When it stops working, or null when it never does. */
	readonly expiresOn: string | null;
	/** When it was last used, or null when it never was (or Cloudflare did not say). */
	readonly lastUsedOn: string | null;
}

// A malformed date is not read as a missing one: "missing" means never expires or never used, which
// would be a finding the account did nothing to earn. It fails the list instead, and the findings
// already open stay open.
const time = v.nullish(offsetTimestamp);

/**
 * One token as it crosses the boundary. Only these keys: the schema drops the rest, names, policies,
 * conditions, emails and token parts included. Exported for the test that holds it to that.
 */
export const accountTokenRecord = v.object({
	id: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
	// A status Cloudflare adds later is not taken for "disabled", which would close what is open.
	status: v.picklist(["active", "disabled", "expired"]),
	issued_on: time,
	expires_on: time,
	last_used_on: time,
});

const tokensResponse = v.object({
	success: v.literal(true),
	result: v.array(accountTokenRecord),
	// What the list says of its own size. Without it, a short page cannot be told from the last one.
	result_info: v.object({
		per_page: positiveInteger,
		total_count: nonNegativeInteger,
		// Checked when present, so a page sent twice, or one that is not what it says, is caught.
		page: v.optional(positiveInteger),
		count: v.optional(nonNegativeInteger),
	}),
});

/** Every API token the account owns, active or not, expired ones included. */
export async function listAccountTokens(
	account: { readonly accountId: string; readonly token: string },
	options: FetchOptions = {},
): Promise<AccountToken[]> {
	if (!isAccountId(account.accountId)) {
		throw new UpstreamError("cloudflare", "not_found", "That is not a Cloudflare account id");
	}
	const tokens: AccountToken[] = [];
	const seen = new Set<string>();
	let total: number | undefined;
	for (let page = 1; ; page++) {
		if (page > MAX_PAGES) throw inconsistent("cloudflare kept sending more pages");
		const url = new URL(
			`${apiBase(options, "cloudflare", CLOUDFLARE_API)}/accounts/${account.accountId}/tokens`,
		);
		url.searchParams.set("page", String(page));
		url.searchParams.set("per_page", String(PER_PAGE));
		url.searchParams.set("include_expired", "true");
		const response = await send(
			"cloudflare",
			url.href,
			{ headers: { Authorization: `Bearer ${account.token}`, Accept: "application/json" } },
			options,
		);
		const body = await readJson("cloudflare", response, tokensResponse);
		const info = body.result_info;
		// The count is read once: a list that changes size while it is read is read again next scan,
		// rather than judged from pages that disagree.
		total ??= info.total_count;
		if (
			info.total_count !== total ||
			body.result.length > info.per_page ||
			(info.page !== undefined && info.page !== page) ||
			(info.count !== undefined && info.count !== body.result.length)
		) {
			throw inconsistent("cloudflare's token pages disagree with each other");
		}
		for (const item of body.result) {
			// A token met twice means a page was repeated or the list moved under the read: counting it
			// twice would make the list look complete while another token was never read.
			if (seen.has(item.id)) throw inconsistent("cloudflare sent a token twice");
			seen.add(item.id);
			tokens.push({
				id: item.id,
				status: item.status,
				issuedOn: item.issued_on ?? null,
				expiresOn: item.expires_on ?? null,
				lastUsedOn: item.last_used_on ?? null,
			});
		}
		// A page shorter than asked for is not the end: only the count is.
		if (tokens.length === total) return tokens;
		if (tokens.length > total || body.result.length === 0) {
			throw inconsistent("cloudflare's token pages do not add up to its count");
		}
	}
}

function inconsistent(message: string): UpstreamError {
	return new UpstreamError("cloudflare", "invalid_response", message);
}
