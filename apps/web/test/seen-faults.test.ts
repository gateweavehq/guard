import { afterEach, describe, expect, it } from "vitest";
import { notChecked } from "../src/lib/not-checked";
import { cloudflareToken, HOURLY, origin, startWorld, type World } from "./connections-world";
import { ACCOUNT_ID } from "./upstreams";

// A failure that keeps mail or alerts from a person shows on /health/jobs, against the built Worker.

let world: World;
afterEach(async () => {
	await world?.dispose();
});

async function state(name: string) {
	const response = await world.guard.fetch(`${origin}/health/jobs`);
	const body = (await response.json()) as { jobs: { name: string; state: string }[] };
	return body.jobs.find((job) => job.name === name)?.state;
}
const sql = (statement: string) => world.guard.db.prepare(statement).run();

async function connected(options: Parameters<typeof startWorld>[0] = {}) {
	world = await startWorld(options);
	const account = world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1), []);
	account.auditLog = [];
	const { connection } = await world.connectCloudflare(ACCOUNT_ID, cloudflareToken(1), "Main");
	return { account, connection };
}

const askReset = () =>
	world.guard.fetch(`${origin}/api/auth/request-password-reset`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ email: "owner@example.com", redirectTo: "/reset-password" }),
	});

describe("GET /health/jobs", () => {
	it("shows a sign-in mail that did not go, until a later one goes", async () => {
		await connected();
		expect(await state("mail")).toBe("ok");
		await world.guard.refuseEmail("E_SENDER_NOT_VERIFIED");
		await askReset();
		await expect.poll(() => state("mail")).toBe("failed");
		await world.guard.refuseEmail(null);
		await sql("UPDATE job_run SET finished_at = finished_at - 3600001 WHERE name = 'mail'");
		await askReset();
		await expect.poll(() => state("mail")).toBe("ok");
	});

	it("says nothing of an address that refuses mail", async () => {
		await connected();
		await world.guard.refuseEmail("E_RECIPIENT_SUPPRESSED");
		await askReset();
		const before = (await world.guard.emails()).length;
		await world.guard.refuseEmail(null);
		await askReset();
		await expect.poll(async () => (await world.guard.emails()).length).toBeGreaterThan(before);
		expect(await state("mail")).toBe("ok");
	});

	it("fails notifications when the sender is not an address", async () => {
		await connected({ settings: { EMAIL_FROM: "Guard <not an address>" } });
		await world.guard.runScheduled(0, HOURLY);
		expect(await state("notifications")).toBe("failed");
	});

	it("fails scans when what changed in an account could not be stored", async () => {
		const { account, connection } = await connected();
		await sql(
			`CREATE TRIGGER no_counts BEFORE INSERT ON account_change_count
			BEGIN SELECT RAISE(ABORT, 'no'); END`,
		);
		account.auditLog?.push({
			id: "entry-1",
			action: { type: "create", result: "success", time: new Date().toISOString() },
			actor: { id: "a", type: "user", context: "dash" },
			resource: { id: "r", product: "accounts", type: "token" },
		});
		await world.scanDue([connection.id]);
		const row = await world.guard.db
			.prepare("SELECT changes_outcome FROM connection")
			.first<{ changes_outcome: string }>();
		expect(row?.changes_outcome).toBe("unrecorded");
		expect(await state("scans")).toBe("failed");
	});

	it("fails scans when two of one kind were last answered badly and none worked", async () => {
		const { connection } = await connected();
		await world.guard.runScheduled(0, HOURLY);
		await sql("UPDATE connection SET last_scan_outcome = 'unavailable'");
		// One customer's provider is that customer's matter.
		expect(await state("scans")).not.toBe("failed");
		await world.guard.db
			.prepare(
				`INSERT INTO connection (id, organization_id, kind, target, name, token_sealed, token_hint,
					added_by, added_at, next_scan_at, last_scan_outcome)
				SELECT 'second', organization_id, kind, 'other', 'Other', token_sealed, token_hint,
					added_by, added_at, next_scan_at, 'invalid_response' FROM connection WHERE id = ?1`,
			)
			.bind(connection.id)
			.run();
		expect(await state("scans")).toBe("failed");
	});
});

describe("the weekly summary", () => {
	it("names account changes that were not read", () => {
		const read = {
			lastScanOutcome: "ok",
			trafficOutcome: "ok",
			tokensOutcome: "ok",
			dnssecOutcome: "ok",
			lockfilesOutcome: null,
		};
		expect(notChecked({ ...read, changesOutcome: "unavailable" })).toEqual(["account changes"]);
	});
});
