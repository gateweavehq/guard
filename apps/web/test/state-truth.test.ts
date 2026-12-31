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
