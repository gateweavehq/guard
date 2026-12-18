import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudflareToken, startWorld, type World } from "./connections-world";

let accounts = 0;
/** A Cloudflare account id of its own, so each test connects without meeting another's. */
const nextAccount = () => (0x900 + ++accounts).toString(16).padStart(32, "c");

const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

/** What Guard must never keep of a token: a person's words, its policies, IPs, creator and value. */
const NEVER = [
	"Deploy for the payroll site",
	"payroll-zone",
	"203.0.113.9",
	"token-maker@example.net",
	"cfat_PrEf",
	"SuFx",
];

function apiToken(id: string, fields: Record<string, unknown> = {}) {
	return {
		id,
		name: "Deploy for the payroll site",
		status: "active",
		issued_on: ago(400),
		modified_on: ago(400),
		expires_on: new Date(Date.now() + 30 * DAY_MS).toISOString(),
		last_used_on: ago(1),
		policies: [{ effect: "allow", resources: { "com.cloudflare.api.account.payroll-zone": "*" } }],
		condition: { request_ip: { in: ["203.0.113.9/32"] } },
		creator_email_at_creation: "token-maker@example.net",
		token_prefix: "cfat_PrEf",
		token_suffix: "SuFx",
		...fields,
	};
}

describe("the account's API tokens", () => {
	let world: World;
	beforeAll(async () => {
		world = await startWorld();
	});
	afterAll(async () => {
		await world?.dispose();
	});

	it("finds a token that never expires, on any page, keeps it open while unjudged, and closes it when fixed", async () => {
		const account = nextAccount();
		const token = cloudflareToken(70);
		const fake = world.upstream.addAccount(account, token);
		// 50 tokens that are fine fill the first page; the one that never expires is on the second.
		fake.apiTokens = [
			...Array.from({ length: 50 }, (_, at) => apiToken(`fine${at}`)),
			apiToken("forever", { expires_on: null }),
		];
		const { connection } = await world.connectCloudflare(account, token);

		const open = async () =>
			(await world.findingRows(connection.id)).filter((row) => row.kind.startsWith("api_token"));
		const [found] = await open();
		expect(found).toMatchObject({
			kind: "api_token_no_expiry",
			severity: "moderate",
			subject: "API token forever",
			title: "An API token never expires",
			resolved_at: null,
		});
		expect(await open()).toHaveLength(1);

		// Nothing of what a token record carries besides its id and dates is anywhere in the database.
		const { results: tables } = await world.guard.db
			.prepare(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
			)
			.all<{ name: string }>();
		for (const { name } of tables) {
			const rows = JSON.stringify(
				(await world.guard.db.prepare(`SELECT * FROM "${name}"`).all()).results,
			);
			for (const never of NEVER) expect(rows, `${never} in ${name}`).not.toContain(never);
		}

		// A token that may no longer list tokens, or a list that fails, judges nothing: it stays open.
		fake.apiTokens = null;
		await world.scanDue([connection.id]);
		expect((await open())[0]?.resolved_at).toBeNull();
		fake.apiTokens = [apiToken("forever", { expires_on: null })];
		fake.apiTokensStatus = 503;
		await world.scanDue([connection.id]);
		expect((await open())[0]?.resolved_at).toBeNull();

		// Given an expiry, it is fixed, and the finding closes.
		fake.apiTokensStatus = undefined;
		fake.apiTokens = [apiToken("forever")];
		await world.scanDue([connection.id]);
		expect((await open())[0]?.resolved_at).not.toBeNull();
		const closed = (await open())[0];

		// Its expiry taken away again, the same finding opens again: one row, never a second.
		fake.apiTokens = [apiToken("forever", { expires_on: null })];
		await world.scanDue([connection.id]);
		const reopened = await open();
		expect(reopened).toHaveLength(1);
		expect(reopened[0]).toMatchObject({
			id: closed?.id,
			fingerprint: closed?.fingerprint,
			kind: "api_token_no_expiry",
			resolved_at: null,
		});
	});

	it("keeps findings open when a token's dates are malformed", async () => {
		const account = nextAccount();
		const token = cloudflareToken(72);
		const fake = world.upstream.addAccount(account, token);
		fake.apiTokens = [apiToken("forever", { expires_on: null })];
		const { connection } = await world.connectCloudflare(account, token);
		const open = async () =>
			(await world.findingRows(connection.id)).filter(
				(row) => row.kind.startsWith("api_token") && row.resolved_at === null,
			);
		expect(await open()).toHaveLength(1);

		// A malformed date judges nothing: the finding is neither closed nor joined by a false one.
		fake.apiTokens = [
			apiToken("forever", { expires_on: "soon" }),
			apiToken("fresh", { last_used_on: "yesterday" }),
		];
		await world.scanDue([connection.id]);
		expect((await open()).map((row) => row.subject)).toEqual(["API token forever"]);
		expect(await world.tokensOutcome(connection.id)).toBe("invalid_response");
	});

	it("keeps findings open when a page of the list comes twice", async () => {
		const account = nextAccount();
		const token = cloudflareToken(74);
		const fake = world.upstream.addAccount(account, token);
		// Two full pages of 50, the one that never expires last: page one sent twice adds up to the
		// count exactly, so only the page number and the repeated ids can tell.
		fake.apiTokens = [
			...Array.from({ length: 99 }, (_, at) => apiToken(`fine${at}`)),
			apiToken("forever", { expires_on: null }),
		];
		const { connection } = await world.connectCloudflare(account, token);
		const open = async () =>
			(await world.findingRows(connection.id)).filter(
				(row) => row.kind.startsWith("api_token") && row.resolved_at === null,
			);
		expect((await open()).map((row) => row.subject)).toEqual(["API token forever"]);

		// Page one sent again for page two: the list never reached the token, so nothing closes.
		fake.apiTokensRepeatPage = 1;
		await world.scanDue([connection.id]);
		expect((await open()).map((row) => row.subject)).toEqual(["API token forever"]);
		expect(await world.tokensOutcome(connection.id)).toBe("invalid_response");
	});

	it("records that the check is off, and says so on the connection page", async () => {
		const account = nextAccount();
		const token = cloudflareToken(73);
		world.upstream.addAccount(account, token);
		const { connection, scan } = await world.connectCloudflare(account, token);
		expect(scan.outcome).toBe("ok");
		expect(await world.tokensOutcome(connection.id)).toBe("forbidden");
		const page = await world.page(`/${world.slug}/connections`);
		expect(page.text).toContain("Account API Tokens › Read is missing, so this check is off");
	});

	it("says nothing of tokens when the token may not list them", async () => {
		const account = nextAccount();
		const token = cloudflareToken(71);
		world.upstream.addAccount(account, token);
		const { connection, scan } = await world.connectCloudflare(account, token);
		expect(scan.outcome).toBe("ok");
		expect(
			(await world.findingRows(connection.id)).filter((row) => row.kind.startsWith("api_token")),
		).toEqual([]);
	});
});
