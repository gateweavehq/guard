import { afterEach, describe, expect, it } from "vitest";
import { cloudflareToken, HOURLY, origin, startWorld, type World } from "./connections-world";
import { ACCOUNT_ID } from "./upstreams";

// A notice is marked as given only once it went, and is given only while it is still true, against
// the built Worker.

const HOUR = 60 * 60 * 1000;
const HOOK = "https://hooks.example.com/guard";

let world: World;
afterEach(async () => {
	await world?.dispose();
});

const insight = (id: string, subject: string) => ({
	id,
	issue_class: "exposed_rdp_server",
	subject,
	severity: "critical",
});

async function setUp(options: Parameters<typeof startWorld>[0] = {}) {
	world = await startWorld(options);
	await world.guard.db.prepare("UPDATE user SET email_verified = 1").run();
	const account = world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1), []);
	const { connection } = await world.connectCloudflare(ACCOUNT_ID, cloudflareToken(1), "Main");
	return { account, connection };
}

const toOwner = async (subject: string) =>
	(await world.guard.emails()).filter(
		(email) => email.to === "owner@example.com" && email.subject.includes(subject),
	);

const run = (hours = 0) => world.guard.runScheduled(0, HOURLY, new Date(Date.now() + hours * HOUR));

describe("an alert over an address's allowance", () => {
	it("stays to be told, and takes nothing from the sign-in emails", async () => {
		const { account, connection } = await setUp();
		for (let found = 1; found <= 6; found++) {
			account.insights.push(insight(`i${found}`, `${found}.example.com`));
			await world.scanDue([connection.id]);
			// The hour's one alert is free again.
			await world.guard.db.prepare("UPDATE notification_log SET sent_at = sent_at - 3600001").run();
		}
		expect(await toOwner("serious finding")).toHaveLength(5);
		const untold = await world.guard.db
			.prepare("SELECT subject FROM finding WHERE notified_at IS NULL")
			.all<{ subject: string }>();
		expect(untold.results.map((row) => row.subject)).toEqual(["6.example.com"]);

		const before = (await world.guard.emails()).length;
		await world.guard.fetch(`${origin}/api/auth/request-password-reset`, {
			method: "POST",
			headers: { "content-type": "application/json", origin },
			body: JSON.stringify({ email: "owner@example.com", redirectTo: "/reset-password" }),
		});
		await expect.poll(async () => (await world.guard.emails()).length).toBe(before + 1);
	});
});

describe("the email that calls were given up", () => {
	it("waits for an owner with a verified address", async () => {
		await setUp();
		await world.guard.db
			.prepare(
				`INSERT INTO finding_webhook (organization_id, url, secret_sealed, created_at, gave_up_at)
				VALUES (?1, ?2, 'unused', ?3, ?3)`,
			)
			.bind(world.workspaceId, HOOK, Date.now())
			.run();
		await world.guard.db.prepare("UPDATE user SET email_verified = 0").run();
		await run();
		const told = () =>
			world.guard.db
				.prepare("SELECT owners_told_at FROM finding_webhook")
				.first<{ owners_told_at: number | null }>();
		expect((await told())?.owners_told_at).toBeNull();

		await world.guard.db.prepare("UPDATE user SET email_verified = 1").run();
		const before = (await world.guard.emails()).length;
		await run(1);
		expect((await world.guard.emails()).length).toBe(before + 1);
		expect((await told())?.owners_told_at).not.toBeNull();
	});
});

describe("a webhook call that is tried again", () => {
	it("names only what is still open, and is dropped when nothing is", async () => {
		const { account, connection } = await setUp({ scheduledClock: true });
		const bodies: string[] = [];
		let status = 500;
		world.upstream.hosts["hooks.example.com"] = async (request: Request) => {
			bodies.push(await request.text());
			return new Response(null, { status });
		};
		const added = await world.guard.fetch(`${origin}/api/webhooks/${world.slug}`, {
			method: "POST",
			headers: { ...world.owner.headers, origin },
			body: JSON.stringify({ action: "add", url: HOOK }),
		});
		expect(added.status).toBe(200);
		await new Promise((resolve) => setTimeout(resolve, 5));
		account.insights.push(insight("a", "a.example.com"), insight("b", "b.example.com"));
		await world.scanDue([connection.id]);
		await run();
		expect(bodies.at(-1)).toContain("a.example.com");

		const dismiss = (subject: string) =>
			world.guard.db
				.prepare("UPDATE finding SET dismissed_at = ?2 WHERE subject = ?1")
				.bind(subject, Date.now())
				.run();
		await dismiss("a.example.com");
		await run(2);
		expect(bodies.at(-1)).toContain("b.example.com");
		expect(bodies.at(-1)).not.toContain("a.example.com");

		await dismiss("b.example.com");
		const tried = bodies.length;
		status = 200;
		await run(5);
		expect(bodies).toHaveLength(tried);
		const left = await world.guard.db
			.prepare("SELECT COUNT(*) AS n FROM webhook_delivery")
			.first<{ n: number }>();
		expect(left?.n).toBe(0);
	});
});
