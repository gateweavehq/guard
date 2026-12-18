import { z } from "zod";
import { CLOUDFLARE_API, isAccountId } from "./cloudflare";
import { UpstreamError } from "./errors";
import { apiBase, type FetchOptions, readJson, send } from "./http";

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

const time = z.string().datetime({ offset: true }).nullish().catch(null);

const tokensResponse = z.object({
	success: z.literal(true),
	result: z.array(
		// Only these keys: zod drops the rest, names, policies, conditions, emails and token parts included.
		z.object({
			id: z.string().min(1).max(64),
			status: z.enum(["active", "disabled", "expired"]).catch("disabled"),
			issued_on: time,
			expires_on: time,
			last_used_on: time,
		}),
	),
	result_info: z
		.object({ total_pages: z.number().int().nonnegative().optional() })
		.partial()
		.nullish()
		.catch(null),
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
	for (let page = 1; ; page++) {
		if (page > MAX_PAGES) {
			throw new UpstreamError(
				"cloudflare",
				"invalid_response",
				"cloudflare kept sending more pages",
			);
		}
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
		for (const item of body.result) {
			tokens.push({
				id: item.id,
				status: item.status,
				issuedOn: item.issued_on ?? null,
				expiresOn: item.expires_on ?? null,
				lastUsedOn: item.last_used_on ?? null,
			});
		}
		const pages = body.result_info?.total_pages;
		if (body.result.length < PER_PAGE || (pages !== undefined && page >= pages)) return tokens;
	}
}
