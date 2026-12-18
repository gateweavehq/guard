import { describe, expect, it } from "vitest";
import { listAccountTokens } from "../src/account-tokens";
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
				result_info: { page: 1, total_pages: 1 },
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
				result_info: { page: n, total_pages: 2 },
			});
		});
		const tokens = await listAccountTokens(credentials, { fetch });
		expect(tokens).toHaveLength(53);
		expect(tokens.at(-1)).toMatchObject({ id: "p2-2", status: "active", expiresOn: null });
		expect(requests).toHaveLength(2);
	});

	it("fails rather than return part of the list when a later page fails", async () => {
		const { fetch } = fakeFetch((request) =>
			new URL(request.url).searchParams.get("page") === "1"
				? json({
						success: true,
						result: Array.from({ length: 50 }, (_, at) => record(`p1-${at}`)),
						result_info: { page: 1, total_pages: 2 },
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
