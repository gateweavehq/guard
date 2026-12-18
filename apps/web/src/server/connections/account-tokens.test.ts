import type { AccountToken } from "@gateweave/guard-scan";
import { describe, expect, it } from "vitest";
import {
	NO_EXPIRY_KIND,
	readConnectionTokens,
	tokenFindings,
	tokensPrefix,
	UNUSED_KIND,
} from "./account-tokens";

const ACCOUNT = "023e105f4ecef8ad9ca31a8372d0c353";
const NOW = Date.parse("2026-12-18T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

function token(over: Partial<AccountToken> = {}): AccountToken {
	return {
		id: "t1",
		status: "active",
		issuedOn: at(400),
		expiresOn: at(-30),
		lastUsedOn: at(1),
		...over,
	};
}

const kinds = (tokens: AccountToken[]) =>
	tokenFindings(ACCOUNT, tokens, NOW).map((found) => found.kind);

describe("tokenFindings", () => {
	it("reports an active token that never expires", () => {
		const [found] = tokenFindings(ACCOUNT, [token({ expiresOn: null })], NOW);
		expect(found).toMatchObject({
			kind: NO_EXPIRY_KIND,
			severity: "moderate",
			subject: "API token t1",
			title: "An API token never expires",
			url: `https://dash.cloudflare.com/${ACCOUNT}/api-tokens`,
		});
		expect(found?.fingerprint.startsWith(tokensPrefix(ACCOUNT))).toBe(true);
	});

	it("says nothing of a token that expires and is in use", () => {
		expect(kinds([token()])).toEqual([]);
	});

	it("reports a token last used more than 90 days ago, not one used exactly 90 days ago", () => {
		expect(kinds([token({ lastUsedOn: at(90) })])).toEqual([]);
		expect(kinds([token({ lastUsedOn: new Date(NOW - 90 * DAY - 1).toISOString() })])).toEqual([
			UNUSED_KIND,
		]);
	});

	it("reports a never-used token only once it is more than 30 days old", () => {
		expect(kinds([token({ lastUsedOn: null, issuedOn: at(30) })])).toEqual([]);
		const [found] = tokenFindings(
			ACCOUNT,
			[token({ lastUsedOn: null, issuedOn: new Date(NOW - 30 * DAY - 1).toISOString() })],
			NOW,
		);
		expect(found).toMatchObject({ kind: UNUSED_KIND, severity: "low" });
		expect(found?.title).toBe("An API token has never been used");
	});

	it("does not call a never-used token unused when its creation time is unknown", () => {
		expect(kinds([token({ lastUsedOn: null, issuedOn: null })])).toEqual([]);
	});

	it("ignores tokens that are disabled or expired", () => {
		expect(
			kinds([
				token({ status: "disabled", expiresOn: null, lastUsedOn: null }),
				token({ status: "expired", expiresOn: null, lastUsedOn: null }),
			]),
		).toEqual([]);
	});

	it("names each token by its id, one finding per token and kind", () => {
		const found = tokenFindings(
			ACCOUNT,
			[
				token({ id: "a", expiresOn: null }),
				token({ id: "b", expiresOn: null, lastUsedOn: at(200) }),
			],
			NOW,
		);
		expect(found.map((item) => [item.subject, item.kind])).toEqual([
			["API token a", NO_EXPIRY_KIND],
			["API token b", NO_EXPIRY_KIND],
			["API token b", UNUSED_KIND],
		]);
		expect(new Set(found.map((item) => item.fingerprint)).size).toBe(3);
	});
});

describe("readConnectionTokens", () => {
	it("holds the token findings, and makes none, when the list is refused", async () => {
		const fetch = (async () =>
			new Response(JSON.stringify({ success: false }), { status: 403 })) as typeof globalThis.fetch;
		const read = await readConnectionTokens(ACCOUNT, "test-token", { fetch }, NOW);
		expect(read).toEqual({ outcome: "forbidden", findings: [], held: [tokensPrefix(ACCOUNT)] });
	});
});
