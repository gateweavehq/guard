import {
	type AccountToken,
	type FetchOptions,
	listAccountTokens,
	UpstreamError,
	type UpstreamFailure,
} from "@gateweave/guard-scan";
import type { PresentFinding } from "./findings";

// Findings about the account's own API tokens (`listAccountTokens`): one that never expires, and
// one nobody has used in a long time. Both are Guard's own checks; Security Insights makes neither.
// The list needs Account › Account API Tokens › Read, which is optional: without it these findings
// are neither made nor closed, as Protection's are not without its permissions.

export const NO_EXPIRY_KIND = "api_token_no_expiry";
export const UNUSED_KIND = "api_token_unused";

/** A token not used for this long is reported as unused. */
export const UNUSED_AFTER_MS = 90 * 24 * 60 * 60 * 1000;
/** A token never used is reported only once it is this old, so a new one is not reported on day one. */
export const NEVER_USED_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** What every token finding of an account's fingerprint starts with. */
export const tokensPrefix = (accountId: string) => `tokens:${accountId}:`;

const fingerprintOf = (accountId: string, kind: string, tokenId: string) =>
	`${tokensPrefix(accountId)}${kind}:${tokenId}`;

const dashboardOf = (accountId: string) => `https://dash.cloudflare.com/${accountId}/api-tokens`;

/** The findings an account's tokens make now. Only active tokens count. */
export function tokenFindings(
	accountId: string,
	tokens: readonly AccountToken[],
	now: number,
): PresentFinding[] {
	const found: PresentFinding[] = [];
	for (const token of tokens) {
		if (token.status !== "active") continue;
		// By its id: its name is a person's words, which stay out of findings and email.
		const subject = `API token ${token.id}`;
		if (token.expiresOn === null) {
			found.push({
				fingerprint: fingerprintOf(accountId, NO_EXPIRY_KIND, token.id),
				source: "cloudflare",
				severity: "moderate",
				kind: NO_EXPIRY_KIND,
				subject,
				title: "An API token never expires",
				url: dashboardOf(accountId),
				fixedVersion: null,
				remediation:
					"Give the token an expiry date in Cloudflare's dashboard (API Tokens, Edit, TTL), or roll it and set one. A token that never expires keeps working for whoever has it, long after its purpose is gone.",
				remediationKey: null,
			});
		}
		const lastUsed = token.lastUsedOn === null ? null : Date.parse(token.lastUsedOn);
		const issued = token.issuedOn === null ? null : Date.parse(token.issuedOn);
		const unused =
			lastUsed !== null
				? now - lastUsed > UNUSED_AFTER_MS
				: issued !== null && now - issued > NEVER_USED_AFTER_MS;
		if (unused) {
			found.push({
				fingerprint: fingerprintOf(accountId, UNUSED_KIND, token.id),
				source: "cloudflare",
				severity: "low",
				kind: UNUSED_KIND,
				subject,
				title:
					lastUsed === null
						? "An API token has never been used"
						: "An API token has not been used in over 90 days",
				url: dashboardOf(accountId),
				fixedVersion: null,
				remediation:
					"If nothing needs it any more, delete it in Cloudflare's dashboard (API Tokens). An unused token is access nobody watches.",
				remediationKey: null,
			});
		}
	}
	return found;
}

export interface TokensRead {
	/** `ok`, or why the list could not be read. `forbidden` means the optional permission is missing. */
	outcome: "ok" | UpstreamFailure;
	findings: PresentFinding[];
	/** Fingerprint prefixes this scan could not judge, whose findings stay as they are. */
	held: string[];
}

/** Reads the account's tokens and judges them. Never fails the scan. */
export async function readConnectionTokens(
	accountId: string,
	token: string,
	options: FetchOptions,
	now: number,
): Promise<TokensRead> {
	try {
		const tokens = await listAccountTokens({ accountId, token }, options);
		return { outcome: "ok", findings: tokenFindings(accountId, tokens, now), held: [] };
	} catch (error) {
		if (options.signal?.aborted) throw error;
		const outcome: UpstreamFailure =
			error instanceof UpstreamError ? error.failure : "invalid_response";
		if (!(error instanceof UpstreamError)) {
			console.error(`scan: tokens ${error instanceof Error ? error.name : "failure"}`);
		}
		return { outcome, findings: [], held: [tokensPrefix(accountId)] };
	}
}
