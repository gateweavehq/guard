import { afterEach, describe, expect, it } from "vitest";
import { isSealer, sealerFor } from "../src/server/secrets";
import { cloudflareToken, origin, startWorld, type World } from "./connections-world";
import { ACCOUNT_ID } from "./upstreams";

// The scheduled jobs are watched, and an email that reaches nobody is not lost.

const HOUR = 60 * 60 * 1000;
const HOURLY = "0 * * * *";

interface Health {
	ok: boolean;
	jobs: { name: string; ageMinutes: number; state: string }[];
}

let world: World;
afterEach(async () => {
	await world?.dispose();
});

/** A connection, and after it a new critical finding that the next hourly run will find. */
async function withFinding() {
	world = await startWorld();
	await world.guard.db.prepare("UPDATE user SET email_verified = 1").run();
	const account = world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1), []);
	const { connection } = await world.connectCloudflare(ACCOUNT_ID, cloudflareToken(1), "Main");
	account.insights.push({
		id: "i1",
		issue_class: "hsts_not_enabled",
		subject: "example.com",
		severity: "Critical",
	});
	await world.guard.db.prepare("UPDATE connection SET next_scan_at = 0").run();
	return connection;
}

/** A weekday that is not a Monday, so that no weekly summary joins in. */
const hourly = () => {
	const at = new Date();
	if (at.getUTCDay() === 1) at.setUTCDate(at.getUTCDate() + 1);
	return world.guard.runScheduled(0, HOURLY, at);
};

async function health() {
	const response = await world.guard.fetch(`${origin}/health/jobs`);
	return { response, body: (await response.json()) as Health };
}
const state = async (name: string) =>
	(await health()).body.jobs.find((job) => job.name === name)?.state;

const mails = async (subject: string) =>
	(await world.guard.emails()).filter((email) => email.subject.includes(subject));

describe("an alert that no mail took", () => {
	it("is told again the next hour, and then once", async () => {
		await withFinding();
		await world.guard.refuseEmail("E_DELIVERY_FAILED");
		await hourly();
		expect(await mails("serious finding")).toEqual([]);
		expect(await state("notifications")).toBe("failed");
		await world.guard.refuseEmail(null);
		await hourly();
		await hourly();
		expect(await mails("serious finding")).toHaveLength(1);
		expect(await state("notifications")).toBe("ok");
	});

	it("is not repeated to an address that refuses for good", async () => {
		await withFinding();
		await world.guard.refuseEmail("E_RECIPIENT_SUPPRESSED");
		await hourly();
		await world.guard.refuseEmail(null);
		await hourly();
		expect(await mails("serious finding")).toEqual([]);
	});
});

describe("GET /health/jobs", () => {
	it("answers without a session, with names and ages only", async () => {
		world = await startWorld();
		await hourly();
		await world.guard.runScheduled();
		const { response, body } = await health();
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("public, max-age=60");
		expect(response.headers.getSetCookie()).toEqual([]);
		expect(body.ok).toBe(true);
		for (const job of body.jobs) expect(Object.keys(job)).toEqual(["name", "ageMinutes", "state"]);
	});

	it("calls a job late, and the scans late when a due connection waits", async () => {
		const connection = await withFinding();
		await world.guard.db.prepare("UPDATE connection SET next_scan_at = ?1").bind(Date.now()).run();
		await world.guard.db
			.prepare("UPDATE job_run SET finished_at = ?1 WHERE name = 'reports'")
			.bind(Date.now() - 3 * HOUR)
			.run();
		expect(await state("reports")).toBe("late");
		expect(await state("scans")).toBe("ok");
		await world.guard.db
			.prepare("UPDATE connection SET next_scan_at = ?1 WHERE id = ?2")
			.bind(Date.now() - 3 * HOUR, connection.id)
			.run();
		expect(await state("scans")).toBe("late");
		expect((await health()).response.status).toBe(503);
	});
});

it("runs the other clean-ups when one fails, and says that the job failed", async () => {
	await withFinding();
	await world.guard.db
		.prepare(
			"INSERT INTO notification_log (organization_id, kind, period, sent_at) VALUES (?1, 'alert', 'old', 0)",
		)
		.bind(world.workspaceId)
		.run();
	await world.guard.db.prepare("ALTER TABLE verification RENAME TO verification_gone").run();
	await world.guard.runScheduled();
	expect(
		await world.guard.db.prepare("SELECT 1 FROM notification_log WHERE period = 'old'").first(),
	).toBeNull();
	expect(await state("prune")).toBe("failed");
});

it("mails the owners once when a webhook call is given up", async () => {
	await withFinding();
	const db = world.guard.db;
	const now = Date.now();
	// The receiver answers badly. A secret that will not open would mean nothing was sent at all.
	world.upstream.hosts["hooks.example.com"] = async () => new Response("", { status: 500 });
	const sealer = await sealerFor({ SECRETS_KEY: world.key }, world.workspaceId);
	if (!isSealer(sealer)) throw new Error("no key");
	const secret = await sealer.seal(
		`webhook:${world.workspaceId}`,
		`whsec_${Buffer.from("a-test-secret-of-32-bytes-length").toString("base64")}`,
	);
	await db
		.prepare(
			"INSERT INTO finding_webhook (organization_id, url, secret_sealed, created_at) VALUES (?1, 'https://hooks.example.com/guard', ?3, ?2)",
		)
		.bind(world.workspaceId, now, secret)
		.run();
	const give = (id: string) =>
		db
			.prepare(
				`INSERT INTO webhook_delivery (id, organization_id, findings, status, attempts, next_attempt_at, created_at, updated_at)
				VALUES (?1, ?2, '[]', 'pending', 5, 0, ?3, ?3)`,
			)
			.bind(id, world.workspaceId, now - 25 * HOUR)
			.run();
	await give("d1");
	await hourly();
	await give("d2");
	await hourly();
	expect(await mails("webhook is not answering")).toHaveLength(1);
});

describe("what our side could not do (AGT-420)", () => {
	it("fails the scans when a token will not open, and stays failed until it scans again", async () => {
		const connection = await withFinding();
		const { token_sealed: sealed } = (await world.guard.db
			.prepare("SELECT token_sealed FROM connection WHERE id = ?1")
			.bind(connection.id)
			.first<{ token_sealed: string }>()) ?? { token_sealed: "" };
		await world.guard.db
			.prepare("UPDATE connection SET token_sealed = 'v2.gone.x' WHERE id = ?1")
			.bind(connection.id)
			.run();
		await hourly();
		expect(await state("scans")).toBe("failed");
		// The next hour has nothing due: still failed.
		await hourly();
		expect(await state("scans")).toBe("failed");
		await world.guard.db
			.prepare("UPDATE connection SET token_sealed = ?1, next_scan_at = 0 WHERE id = ?2")
			.bind(sealed, connection.id)
			.run();
		await hourly();
		expect(await state("scans")).toBe("ok");
	});

	it("keeps the scans ok when one customer's own token was revoked", async () => {
		world = await startWorld();
		const account = world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1), []);
		await world.connectCloudflare(ACCOUNT_ID, cloudflareToken(1), "Main");
		account.token = cloudflareToken(9);
		await world.guard.db.prepare("UPDATE connection SET next_scan_at = 0").run();
		await hourly();
		expect(
			(
				await world.guard.db
					.prepare("SELECT last_scan_outcome AS o FROM connection")
					.first<{ o: string }>()
			)?.o,
		).not.toBe("ok");
		expect(await state("scans")).toBe("ok");
	});

	it("fails the webhooks when a call throws on our side, not when the receiver answers badly", async () => {
		await withFinding();
		const db = world.guard.db;
		const now = Date.now();
		await db
			.prepare(
				"INSERT INTO finding_webhook (organization_id, url, secret_sealed, created_at) VALUES (?1, 'https://hooks.example.com/guard', 'unopenable', ?2)",
			)
			.bind(world.workspaceId, now)
			.run();
		await db
			.prepare(
				`INSERT INTO webhook_delivery (id, organization_id, findings, status, attempts, next_attempt_at, created_at, updated_at)
				VALUES ('d1', ?1, '[]', 'pending', 0, 0, ?2, ?2)`,
			)
			.bind(world.workspaceId, now)
			.run();
		// D1 refuses the claim of each call.
		await db
			.prepare(
				"CREATE TRIGGER no_claim BEFORE UPDATE ON webhook_delivery BEGIN SELECT RAISE(ABORT, 'fixture'); END",
			)
			.run();
		await hourly();
		expect(await state("webhooks")).toBe("failed");
	});

	it("keeps the notifications ok when one address is suppressed", async () => {
		await withFinding();
		await world.guard.refuseEmail("E_RECIPIENT_SUPPRESSED");
		await hourly();
		expect(await state("notifications")).toBe("ok");
	});

	it("fails the secrets without a usable key only while something is sealed", async () => {
		world = await startWorld({ withoutKey: true });
		await world.guard.runScheduled();
		expect(await state("secrets")).toBe("ok");
		await world.guard.db
			.prepare(
				"INSERT INTO finding_webhook (organization_id, url, secret_sealed, created_at) VALUES (?1, 'https://hooks.example.com/guard', 'sealed', ?2)",
			)
			.bind(world.workspaceId, Date.now())
			.run();
		await world.guard.runScheduled();
		expect(await state("secrets")).toBe("failed");
	});
});
