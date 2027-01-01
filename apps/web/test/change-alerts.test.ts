import { afterEach, describe, expect, it } from "vitest";
import { cloudflareToken, origin, startWorld, type World } from "./connections-world";
import type { SentEmail } from "./guard-worker";
import { ACCOUNT_ID } from "./upstreams";

// The alert email's account changes, against the built Worker: what a scan of the audit log
// stores is told once, without saying who, what was named or what was sent.

const DAY = 24 * 60 * 60 * 1000;

/** What an entry holds that no email or log may carry. */
const SECRETS = [
	"person@secret.example",
	"198.51.100.77",
	"secret-token-name",
	"secret-zone-name",
	"secret-request-body",
	"secret-resource-id",
	"actor-id-0001",
];

let entries = 0;
const entry = (
	product: string,
	resourceType: string,
	{ type = "create", at = Date.now(), request = {} } = {},
) => ({
	id: `entry-${++entries}`,
	action: { type, result: "success", time: new Date(at).toISOString() },
	actor: {
		id: "actor-id-0001",
		type: "user",
		context: "dash",
		email: "person@secret.example",
		ip_address: "198.51.100.77",
		token_name: "secret-token-name",
	},
	resource: {
		id: "secret-resource-id",
		product,
		type: resourceType,
		request: { ...request, note: "secret-request-body" },
	},
	zone: { id: "zone-1", name: "secret-zone-name" },
});

/** One of each kind that is emailed, and two that are only listed. */
const changes = () => [
	entry("accounts", "api_token"),
	entry("accounts", "member", { type: "update" }),
	entry("waf", "ruleset", { type: "delete" }),
	entry("dns_records", "dns_record", { type: "update", request: { proxied: false } }),
	entry("zones", "ssl_setting", { type: "update", request: { value: "off" } }),
	entry("access", "application", { type: "delete" }),
];

let world: World;
afterEach(async () => {
	await world?.dispose();
});

async function setUp(
	auditLog: Record<string, unknown>[],
	options: Parameters<typeof startWorld>[0] = {},
) {
	world = await startWorld(options);
	await world.guard.db.prepare("UPDATE user SET email_verified = 1").run();
	const fake = world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1));
	fake.auditLog = auditLog;
	const { connection } = await world.connectCloudflare(ACCOUNT_ID, cloudflareToken(1), "Main");
	const scan = () => world.scanDue([connection.id]);
	return { fake, scan };
}

const sent = async (): Promise<SentEmail[]> =>
	(await world.guard.emails()).filter((email) => email.subject.includes("account change"));

/** The alert slot of the last hour is free again, as an hour later. */
const anHourLater = () =>
	world.guard.db.prepare("UPDATE notification_log SET sent_at = sent_at - 3600001").run();

/** Entries made after the first read, which is what is news. */
async function afterFirstRead(log: () => Record<string, unknown>[]) {
	await new Promise((resolve) => setTimeout(resolve, 20));
	return log();
}

describe("the email about changes to an account", () => {
	it("says nothing about what the first read finds, up to 30 days back", async () => {
		const { scan } = await setUp([
			...changes(),
			entry("accounts", "api_token", { at: Date.now() - 29 * DAY }),
		]);
		await scan();
		await anHourLater();
		await scan();
		expect(await sent()).toEqual([]);
	});

	it("is one email for the changes of a scan, and tells each once", async () => {
		const { fake, scan } = await setUp([]);
		fake.auditLog?.push(...(await afterFirstRead(changes)));
		await scan();

		const [email, ...more] = await sent();
		expect(more).toEqual([]);
		expect(email?.to).toBe("owner@example.com");
		expect(email?.subject).toBe(`${world.slug}: 4 account changes to check`);
		for (const said of [
			"API token created or changed (accounts), ",
			"Member added or changed (accounts), ",
			"Rule or ruleset deleted or switched off (waf), ",
			"DNS record no longer proxied (dns_records), ",
			`Open Connections: ${origin}/${world.slug}/connections`,
		]) {
			expect(email?.text).toContain(said);
		}
		expect(email?.headers?.["List-Unsubscribe"]).toMatch(
			new RegExp(`^<${origin}/api/unsubscribe/alert\\.`),
		);
		const everything = JSON.stringify(email) + world.guard.logs.map((l) => l.message).join("\n");
		for (const secret of [...SECRETS, ACCOUNT_ID, cloudflareToken(1)]) {
			expect(everything).not.toContain(secret);
		}

		await anHourLater();
		await scan();
		expect(await sent()).toHaveLength(1);
	});

	it("waits for the next hour's email when this one's is taken", async () => {
		const { fake, scan } = await setUp([]);
		fake.auditLog?.push(...(await afterFirstRead(() => [entry("accounts", "api_token")])));
		await scan();
		fake.auditLog?.push(...(await afterFirstRead(() => [entry("accounts", "member")])));
		await scan();
		expect(await sent()).toHaveLength(1);
		await anHourLater();
		await scan();
		const [, second] = await sent();
		expect(second?.subject).toBe(`${world.slug}: 1 account change to check`);
		expect(second?.text).toContain("Member added or changed");
		expect(second?.text).not.toContain("API token");
	});

	it("tells a change once though a second connection reads it an hour later", async () => {
		const { fake, scan } = await setUp([]);
		const other = world.upstream.addAccount("b".repeat(32), cloudflareToken(2));
		other.auditLog = [];
		const { connection } = await world.connectCloudflare(
			"b".repeat(32),
			cloudflareToken(2),
			"Second",
		);
		const scanOther = () => world.scanDue([connection.id]);
		await scanOther();
		const [change] = await afterFirstRead(() => [entry("accounts", "api_token")]);
		fake.auditLog?.push(change as Record<string, unknown>);
		await scan();
		expect(await sent()).toHaveLength(1);
		await anHourLater();
		other.auditLog.push(change as Record<string, unknown>);
		await scanOther();
		expect(await sent()).toHaveLength(1);
		const read = await world.guard.db
			.prepare("SELECT COUNT(*) AS n FROM account_change")
			.first<{ n: number }>();
		expect(read?.n).toBe(2);
	});

	it("shares one email with a new finding", async () => {
		const { fake, scan } = await setUp([]);
		fake.insights.push({
			id: "i1",
			issue_class: "dmarc",
			subject: "example.com",
			severity: "Critical",
		});
		fake.auditLog?.push(...(await afterFirstRead(() => [entry("accounts", "api_token")])));
		await scan();
		const all = await world.guard.emails();
		const alerts = all.filter((email) => email.subject.includes("serious finding"));
		expect(alerts).toHaveLength(1);
		expect(alerts[0]?.text).toContain("DMARC");
		expect(alerts[0]?.text).toContain("API token created or changed");
		expect(await sent()).toEqual([]);
	});

	it("goes to nobody with alerts off, and is not sent later", async () => {
		const { fake, scan } = await setUp([]);
		await world.guard.db
			.prepare(
				`INSERT INTO notification_preference (organization_id, user_id, alert_email)
				SELECT organization_id, user_id, 0 FROM member`,
			)
			.run();
		fake.auditLog?.push(...(await afterFirstRead(changes)));
		await scan();
		await world.guard.db.prepare("UPDATE notification_preference SET alert_email = 1").run();
		await anHourLater();
		await scan();
		expect(await sent()).toEqual([]);
	});

	it("is not tried again after a failed send, as alerts of findings are not", async () => {
		const { fake, scan } = await setUp([], { ambiguousEmail: "owner@example.com" });
		fake.auditLog?.push(...(await afterFirstRead(() => [entry("accounts", "api_token")])));
		await scan();
		expect(await sent()).toHaveLength(1);
		await anHourLater();
		await scan();
		expect(await sent()).toHaveLength(1);
	});
});
