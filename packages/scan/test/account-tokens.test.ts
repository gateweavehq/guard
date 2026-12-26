import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { accountTokenRecord, listAccountTokens } from "../src/account-tokens";
import { UpstreamError } from "../src/errors";
import { fakeFetch, json } from "./fake-fetch";

const ACCOUNT = "023e105f4ecef8ad9ca31a8372d0c353";
const TOKEN = "test-token-that-must-not-leak";
const credentials = { accountId: ACCOUNT, token: TOKEN };

/** A token record as Cloudflare sends it, with everything Guard must never keep. */
function record(id: string, extra: Record<string, unknown> = {}) {
	return {
		id,
		name: `deploy ${id}`,
		status: "active",
		issued_on: "2026-01-01T00:00:00Z",
		modified_on: "2026-01-01T00:00:00Z",
		last_used_on: "2026-12-01T00:00:00Z",
		policies: [{ effect: "allow", resources: { "com.cloudflare.api.account.secret-zone": "*" } }],
		condition: { request_ip: { in: ["198.51.100.7/32"] } },
		creator_email_at_creation: "person@example.com",
		token_prefix: "cfat_AbCd",
		token_suffix: "WxYz",
		...extra,
	};
}

describe("listAccountTokens", () => {
	it("keeps a token's id, status and dates, and nothing of its name, policies, IPs, creator or value", async () => {
		const { fetch, requests } = fakeFetch(() =>
			json({
				success: true,
				result: [record("t1"), record("t2", { expires_on: "2027-01-01T00:00:00Z" })],
				result_info: { page: 1, per_page: 50, count: 2, total_count: 2 },
			}),
		);
		const tokens = await listAccountTokens(credentials, { fetch });

		expect(tokens).toEqual([
			{
				id: "t1",
				status: "active",
				issuedOn: "2026-01-01T00:00:00Z",
				expiresOn: null,
				lastUsedOn: "2026-12-01T00:00:00Z",
			},
			{
				id: "t2",
				status: "active",
				issuedOn: "2026-01-01T00:00:00Z",
				expiresOn: "2027-01-01T00:00:00Z",
				lastUsedOn: "2026-12-01T00:00:00Z",
			},
		]);
		const kept = JSON.stringify(tokens);
		for (const never of [
			"secret-zone",
			"198.51.100.7",
			"person@example.com",
			"cfat_AbCd",
			"WxYz",
		]) {
			expect(kept).not.toContain(never);
		}

		const [request] = requests;
		expect(request?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
		const url = new URL(request?.url ?? "");
		expect(url.pathname).toBe(`/client/v4/accounts/${ACCOUNT}/tokens`);
		expect(url.searchParams.get("include_expired")).toBe("true");
	});

	it("reads every page", async () => {
		const page = (n: number, count: number) =>
			Array.from({ length: count }, (_, at) => record(`p${n}-${at}`));
		const { fetch, requests } = fakeFetch((request) => {
			const n = Number(new URL(request.url).searchParams.get("page"));
			return json({
				success: true,
				result: n === 1 ? page(1, 50) : page(2, 3),
				result_info: { page: n, per_page: 50, count: n === 1 ? 50 : 3, total_count: 53 },
			});
		});
		const tokens = await listAccountTokens(credentials, { fetch });
		expect(tokens).toHaveLength(53);
		expect(tokens.at(-1)).toMatchObject({ id: "p2-2", status: "active", expiresOn: null });
		expect(requests).toHaveLength(2);
	});

	it("drops every field but the five it needs at the boundary itself", () => {
		// Held to the parsed object, not to what the list makes of it: a schema that let `policies`,
		// `condition` or the creator's email through would fail here even if nothing used them yet.
		const parsed = v.parse(accountTokenRecord, record("t1", { expires_on: null }));
		expect(Object.keys(parsed).sort()).toEqual([
			"expires_on",
			"id",
			"issued_on",
			"last_used_on",
			"status",
		]);
	});

	it("reads on past a short page, until the count says the list is done", async () => {
		const { fetch, requests } = fakeFetch((request) => {
			const n = Number(new URL(request.url).searchParams.get("page"));
			return json({
				success: true,
				// Fewer than asked for on the first page, and the active token on the second.
				result:
					n === 1
						? [record("old", { status: "expired" })]
						: [record("live", { last_used_on: null })],
				result_info: { page: n, per_page: 50, count: 1, total_count: 2 },
			});
		});
		const tokens = await listAccountTokens(credentials, { fetch });
		expect(tokens.map((token) => token.id)).toEqual(["old", "live"]);
		expect(tokens[1]).toMatchObject({ status: "active", lastUsedOn: null });
		expect(requests).toHaveLength(2);
	});

	it.each([
		["no result_info", undefined],
		["no total_count", { page: 1, per_page: 50, count: 1 }],
		["no per_page", { page: 1, count: 1, total_count: 1 }],
	])("fails rather than guess where the list ends with %s", async (_, info) => {
		const { fetch } = fakeFetch(() =>
			json({ success: true, result: [record("t1")], result_info: info }),
		);
		await expect(listAccountTokens(credentials, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it("fails when the pages do not add up to the count", async () => {
		const { fetch } = fakeFetch((request) => {
			const n = Number(new URL(request.url).searchParams.get("page"));
			return json({
				success: true,
				// The count says three; the second page is empty, so the list ends one short.
				result: n === 1 ? [record("a"), record("b")] : [],
				result_info: { page: n, per_page: 50, count: n === 1 ? 2 : 0, total_count: 3 },
			});
		});
		await expect(listAccountTokens(credentials, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it("fails when a page is sent twice, rather than count its tokens twice", async () => {
		// Page one, again, where page two was asked for: [A, A] would add up to the count of two.
		const { fetch } = fakeFetch(() =>
			json({
				success: true,
				result: [record("A")],
				result_info: { per_page: 1, count: 1, total_count: 2 },
			}),
		);
		await expect(listAccountTokens(credentials, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it.each([
		["a page number it did not ask for", { page: 1, per_page: 1, count: 1, total_count: 2 }],
		["a count that is not the page's", { page: 2, per_page: 1, count: 3, total_count: 2 }],
	])("fails on %s", async (_, second) => {
		const { fetch } = fakeFetch((request) =>
			new URL(request.url).searchParams.get("page") === "1"
				? json({
						success: true,
						result: [record("A")],
						result_info: { page: 1, per_page: 1, count: 1, total_count: 2 },
					})
				: json({ success: true, result: [record("B")], result_info: second }),
		);
		await expect(listAccountTokens(credentials, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it("fails when the count changes between pages", async () => {
		const { fetch } = fakeFetch((request) => {
			const n = Number(new URL(request.url).searchParams.get("page"));
			return json({
				success: true,
				result: [record(`p${n}`)],
				result_info: { page: n, per_page: 50, count: 1, total_count: n === 1 ? 3 : 2 },
			});
		});
		await expect(listAccountTokens(credentials, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it.each([
		["expires_on", "next year"],
		["last_used_on", "2026-13-45T99:00:00Z"],
		["issued_on", 1735689600],
	])("fails on a malformed %s rather than read it as missing", async (field, value) => {
		const { fetch } = fakeFetch(() =>
			json({
				success: true,
				result: [record("t1", { [field]: value })],
				result_info: { page: 1, per_page: 50, count: 1, total_count: 1 },
			}),
		);
		await expect(listAccountTokens(credentials, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it("reads a null date and a missing one as missing", async () => {
		const withNull = record("nulls", { expires_on: null, last_used_on: null });
		const { last_used_on: _, ...omitted } = record("omitted");
		const { fetch } = fakeFetch(() =>
			json({
				success: true,
				result: [withNull, omitted],
				result_info: { page: 1, per_page: 50, count: 2, total_count: 2 },
			}),
		);
		const tokens = await listAccountTokens(credentials, { fetch });
		expect(tokens).toEqual([
			expect.objectContaining({ id: "nulls", expiresOn: null, lastUsedOn: null }),
			expect.objectContaining({ id: "omitted", expiresOn: null, lastUsedOn: null }),
		]);
	});

	it("fails on a status it does not know rather than take it for disabled", async () => {
		const { fetch } = fakeFetch(() =>
			json({
				success: true,
				result: [record("t1", { status: "suspended" })],
				result_info: { page: 1, per_page: 50, count: 1, total_count: 1 },
			}),
		);
		await expect(listAccountTokens(credentials, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it("fails rather than return part of the list when a later page fails", async () => {
		const { fetch } = fakeFetch((request) =>
			new URL(request.url).searchParams.get("page") === "1"
				? json({
						success: true,
						result: Array.from({ length: 50 }, (_, at) => record(`p1-${at}`)),
						result_info: { page: 1, per_page: 50, count: 50, total_count: 51 },
					})
				: json({ success: false }, { status: 503 }),
		);
		await expect(listAccountTokens(credentials, { fetch })).rejects.toMatchObject({
			failure: "unavailable",
		});
	});

	it("says forbidden when the token may not list tokens", async () => {
		const { fetch } = fakeFetch(() =>
			json({ success: false, errors: [{ code: 9109 }] }, { status: 403 }),
		);
		const failure = await listAccountTokens(credentials, { fetch }).catch((error) => error);
		expect(failure).toBeInstanceOf(UpstreamError);
		expect(failure.failure).toBe("forbidden");
		expect(String(failure.message)).not.toContain(TOKEN);
	});

	it("refuses an account id that is not one, without asking", async () => {
		const { fetch, requests } = fakeFetch(() => json({}));
		await expect(
			listAccountTokens({ accountId: "../user", token: TOKEN }, { fetch }),
		).rejects.toMatchObject({ failure: "not_found" });
		expect(requests).toHaveLength(0);
	});
});
