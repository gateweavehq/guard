import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudflareToken, startWorld, type World } from "./connections-world";
import { ACCOUNT_ID } from "./upstreams";

// What Guard says about a workspace it could not fully check, and what it calls new, against the
// built Worker, with Cloudflare stood in and email landing in the test's outbox.

const DAY = 24 * 60 * 60 * 1000;

const insight = (id: string, issueClass: string, severity: string) => ({
	id,
	issue_class: issueClass,
	subject: "example.com",
	severity,
});

async function connected(found: ReturnType<typeof insight>[]) {
	const world = await startWorld();
	await world.guard.db.prepare("UPDATE user SET email_verified = 1").run();
	const account = world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1), found);
	// Every optional check allowed, so that a good scan leaves nothing unchecked.
	account.apiTokens = [];
	const { connection } = await world.connectCloudflare(ACCOUNT_ID, cloudflareToken(1), "Main");
	return { world, account, connectionId: connection.id };
}

/** The next Monday at 09:00 UTC, when the weekly summary goes. */
function nextMonday() {
	const at = new Date();
	at.setUTCDate(at.getUTCDate() + (((8 - at.getUTCDay()) % 7) + 1));
	while (at.getUTCDay() !== 1) at.setUTCDate(at.getUTCDate() - 1);
	at.setUTCHours(9, 0, 0, 0);
	return at;
}

const emails = async (world: World, subject: string) =>
	(await world.guard.emails()).filter((email) => email.subject.includes(subject));

describe("a connection that was not read", () => {
	let t: Awaited<ReturnType<typeof connected>>;
	beforeAll(async () => {
		t = await connected([]);
	});
	afterAll(async () => {
		await t.world.dispose();
	});

	const findingsPage = async () => (await t.world.page(`/${t.world.slug}/findings`)).text;

	it("is in order only while every connection was fully checked", async () => {
		expect(await findingsPage()).toContain("Everything Guard reads from your connections");
		t.account.status = 401;
		await t.world.scanDue([t.connectionId]);
		const page = await findingsPage();
		expect(page).toContain("1 connection was not fully checked.");
		expect(page).not.toContain("Everything Guard reads from your connections");
	});

	it("is named in the Monday summary", async () => {
		await t.world.guard.runScheduled(0, "0 * * * *", nextMonday());
		const [digest] = await emails(t.world, "weekly Guard summary");
		expect(digest?.text).toContain("not everything was checked");
		expect(digest?.text).toContain("Main: the last scan did not work");
		expect(digest?.text).toContain("Nothing is open in what was checked.");
		expect(digest?.text).toContain("Open Connections");
		expect(digest?.text).not.toContain("Nothing is open in ws-");
	});
});

describe("the Monday summary's resolved count", () => {
	it("leaves out what was closed on first sight", async () => {
		const t = await connected([
			insight("i1", "hsts_not_enabled", "Critical"),
			insight("i2", "dmarc", "Critical"),
		]);
		const monday = nextMonday();
		// One as the site check closes a finding it never showed, one that was open and went away.
		for (const [kind, after] of [
			["hsts_not_enabled", -1],
			["dmarc", 1],
		] as const) {
			await t.world.guard.db
				.prepare("UPDATE finding SET first_seen_at = ?1, resolved_at = ?1 + ?2 WHERE kind = ?3")
				.bind(monday.getTime() - DAY, after, kind)
				.run();
		}
		await t.world.guard.runScheduled(0, "0 * * * *", monday);
		const [digest] = await emails(t.world, "weekly Guard summary");
		expect(digest?.text).toContain("- Resolved: 1");
		await t.world.dispose();
	});
});

describe("a finding that turns serious later", () => {
	it("is mailed, though it was seen long ago", async () => {
		const t = await connected([insight("i1", "exposed_rdp_server", "Moderate")]);
		await t.world.guard.db
			.prepare(
				"UPDATE finding SET first_seen_at = ?1, raised_at = ?1, notified_at = ?1, hooked_at = ?1",
			)
			.bind(Date.now() - 8 * DAY)
			.run();
		await t.world.scanDue([t.connectionId]);
		expect(await emails(t.world, "serious finding")).toEqual([]);
		t.account.insights = [insight("i1", "exposed_rdp_server", "Critical")];
		await t.world.scanDue([t.connectionId]);
		expect(await emails(t.world, "serious finding")).toHaveLength(1);
		await t.world.dispose();
	});
});

describe("a connection that works again after a long outage", () => {
	it.each([
		["the failures pushed the last good scan out of the list", false],
		["the good scan is already gone", true],
	])("mails what is new when %s", async (_name, pruned) => {
		const t = await connected(pruned ? [insight("i0", "exposed_ssh_server", "Low")] : []);
		await t.world.guard.db
			.prepare(
				`INSERT INTO scan (id, connection_id, started_at, finished_at, outcome, found, new, resolved)
				WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 29)
				SELECT 'failed-' || i, ?1, ?2 + i, ?2 + i, 'unavailable', 0, 0, 0 FROM n`,
			)
			.bind(t.connectionId, Date.now())
			.run();
		t.account.status = 500;
		await t.world.scanDue([t.connectionId]);
		if (pruned) {
			await t.world.guard.db.prepare("DELETE FROM scan WHERE outcome = 'ok'").run();
		}
		t.account.status = undefined;
		t.account.insights.push(insight("i1", "exposed_rdp_server", "Critical"));
		await t.world.scanDue([t.connectionId]);
		expect(await emails(t.world, "serious finding")).toHaveLength(1);
		await t.world.dispose();
	});
});

describe("a finding that was filed, left and came back", () => {
	it.each([
		["after the flap period", 2 * DAY, null],
		["within it", DAY / 24, "filed"],
	])("keeps its marks only when it flapped: %s", async (_name, away, state) => {
		const found = insight("i1", "exposed_rdp_server", "Critical");
		const t = await connected([found]);
		await t.world.guard.db
			.prepare(
				`UPDATE finding SET track_state = 'filed', track_issue_key = 'DEMO-1',
					track_issue_url = 'https://track.example/DEMO-1', track_filed_at = 1, fix_requested_at = 1`,
			)
			.run();
		t.account.insights = [];
		await t.world.scanDue([t.connectionId]);
		await t.world.guard.db
			.prepare("UPDATE finding SET resolved_at = ?1")
			.bind(Date.now() - away)
			.run();
		t.account.insights = [found];
		await t.world.scanDue([t.connectionId]);
		const row = await t.world.guard.db
			.prepare(
				"SELECT resolved_at, track_state, track_issue_key, track_issue_url, fix_requested_at FROM finding",
			)
			.first();
		expect(row).toEqual({
			resolved_at: null,
			track_state: state,
			track_issue_key: state && "DEMO-1",
			track_issue_url: state && "https://track.example/DEMO-1",
			fix_requested_at: state && 1,
		});
		await t.world.dispose();
	});
});

describe("a zone whose yesterday was not read", () => {
	it("does not say there were no rule events", async () => {
		const world = await startWorld();
		world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1));
		const zone = world.upstream.addZone(ACCOUNT_ID, "example.com");
		const day = (back: number) => new Date(Date.now() - back * DAY).toISOString().slice(0, 10);
		zone.days[day(2)] = {
			actions: [{ action: "block", source: "firewallCustom", count: 5 }],
			countries: [],
			hosts: [],
		};
		await world.connectCloudflare(ACCOUNT_ID, cloudflareToken(1), "Main");
		const page = async () => (await world.page(`/${world.slug}/traffic`)).text;
		expect(await page()).toContain("No rule events for yesterday.");
		await world.guard.db.prepare("UPDATE traffic_zone SET last_day = ?1").bind(day(2)).run();
		await world.guard.db.prepare("DELETE FROM traffic_count WHERE day = ?1").bind(day(1)).run();
		const after = await page();
		expect(after).toContain("Yesterday has not been read yet.");
		expect(after).not.toContain("No rule events for yesterday.");
		await world.dispose();
	});
});

describe("an account's changes", () => {
	it("are said to be missing only since the date read from, and not while behind", async () => {
		const world = await startWorld();
		const account = world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1));
		account.auditLog = [];
		await world.connectCloudflare(ACCOUNT_ID, cloudflareToken(1), "Main");
		const view = async () => (await world.connections()).body.connections[0]?.accountChanges;
		const readFrom = (await view())?.readFrom ?? 0;
		expect(Math.abs(Date.now() - 30 * DAY - readFrom)).toBeLessThan(DAY);
		const page = async () => (await world.page(`/${world.slug}/connections`)).text;
		expect(await page()).toContain("No change of a kind that is listed here since");
		await world.guard.db.prepare("UPDATE connection SET changes_behind = 1").run();
		expect(await page()).not.toContain("No change of a kind that is listed here");
		await world.dispose();
	});
});
