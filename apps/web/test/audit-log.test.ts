import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudflareToken, origin, startWorld, type World } from "./connections-world";

let accounts = 0;
const nextAccount = () => (0x500 + ++accounts).toString(16).padStart(32, "d");
const DAY_MS = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MINUTE = 60_000;

/** What an entry holds that must reach nothing: who did it, from where, and what was sent. */
const SECRETS = [
	"person@secret.example",
	"198.51.100.77",
	"SecretAgent/1.0",
	"secret-token-name",
	"secret-account-name",
	"secret-zone-name",
	"/secret/uri",
	"secret-request-body",
	"secret-response-body",
	"secret-description",
	"actor-id-0001",
];

interface Entry {
	id: string;
	type?: string;
	result?: string;
	time?: string;
	product: string;
	resourceType: string;
	resourceId?: string;
	request?: Record<string, unknown>;
}

const entry = ({ id, type = "create", result = "success", time, ...of }: Entry) => ({
	id,
	account: { id: "a", name: "secret-account-name" },
	action: { type, result, time: time ?? ago(10 * MINUTE), description: "secret-description" },
	actor: {
		id: "actor-id-0001",
		type: "user",
		context: "dash",
		email: "person@secret.example",
		ip_address: "198.51.100.77",
		token_id: "tok123",
		token_name: "secret-token-name",
	},
	raw: { uri: "/secret/uri", user_agent: "SecretAgent/1.0", method: "POST", status_code: 200 },
	resource: {
		id: of.resourceId ?? `res-${id}`,
		product: of.product,
		type: of.resourceType,
		request: { ...of.request, note: "secret-request-body" },
		response: { note: "secret-response-body" },
	},
	zone: { id: "zone-1", name: "secret-zone-name" },
});

const token = (id: string, more: Partial<Entry> = {}) =>
	entry({ id, product: "accounts", resourceType: "api_token", ...more });
const dns = (id: string, proxied: boolean) =>
	entry({
		id,
		type: "update",
		product: "dns_records",
		resourceType: "dns_record",
		request: { proxied },
	});

describe("what changed in a Cloudflare account", () => {
	let world: World;
	beforeAll(async () => {
		world = await startWorld();
	});
	afterAll(async () => {
		await world?.dispose();
	});

	async function connect(auditLog?: Record<string, unknown>[]) {
		const account = nextAccount();
		const key = cloudflareToken(80 + accounts);
		const fake = world.upstream.addAccount(account, key);
		if (auditLog) fake.auditLog = auditLog;
		const { connection } = await world.connectCloudflare(account, key);
		return { fake, id: connection.id, account };
	}
	const view = async (id: string) =>
		(await world.connections()).body.connections.find((one) => one.id === id)?.accountChanges;
	const rows = async (id: string) =>
		(
			await world.guard.db
				.prepare("SELECT * FROM account_change WHERE connection_id = ?1 ORDER BY entry_id")
				.bind(id)
				.all<Record<string, unknown>>()
		).results;
	const counted = async (id: string) =>
		(await view(id))?.products.reduce((sum, row) => sum + row.count, 0);

	it("lists the changes worth a look, counts the rest, and keeps nothing of who or what", async () => {
		const { id, account } = await connect([
			token("t1"),
			dns("d1", false),
			dns("d2", true),
			entry({ id: "r1", type: "delete", product: "waf", resourceType: "ruleset" }),
			entry({ id: "c1", product: "cache", resourceType: "purge" }),
		]);
		expect((await rows(id)).map((row) => [row.entry_id, row.kind])).toEqual([
			["d1", "dns_unproxied"],
			["r1", "rule_removed"],
			["t1", "token_changed"],
		]);
		const seen = await view(id);
		expect(seen).toMatchObject({
			outcome: "ok",
			behind: false,
			logUrl: `https://dash.cloudflare.com/${account}/audit-log`,
		});
		expect(seen?.changes).toHaveLength(3);
		expect(await counted(id)).toBe(5);

		const { results: tables } = await world.guard.db
			.prepare(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
			)
			.all<{ name: string }>();
		const stored = [];
		for (const { name } of tables) {
			stored.push((await world.guard.db.prepare(`SELECT * FROM "${name}"`).all()).results);
		}
		const everywhere = [
			JSON.stringify(stored),
			JSON.stringify((await world.connections()).body),
			JSON.stringify(world.guard.logs),
			await (
				await world.guard.fetch(`${origin}/${world.slug}/connections`, {
					headers: world.owner.headers,
				})
			).text(),
		].join();
		for (const secret of SECRETS) expect(everywhere, secret).not.toContain(secret);
	});

	it("takes no view and no failed action for a change", async () => {
		const { fake, id } = await connect([
			token("v1", { type: "view" }),
			token("f1", { result: "failure" }),
			token("ok1"),
		]);
		expect((await rows(id)).map((row) => row.entry_id)).toEqual(["ok1"]);
		expect(await counted(id)).toBe(1);
		const [query] = fake.auditQueries ?? [];
		expect(query?.get("action_type.not")).toBe("view");
		expect(query?.get("action_result.not")).toBe("failure");
	});

	it("stores and counts an entry once, however often the windows overlap", async () => {
		const { fake, id } = await connect([token("a"), token("b", { time: ago(5 * MINUTE) })]);
		await world.scanDue([id]);
		// One logged late, older than the last read, and one new.
		fake.auditLog?.push(token("late", { time: ago(20 * MINUTE) }), token("new", { time: ago(0) }));
		await world.scanDue([id]);
		await world.scanDue([id]);
		expect((await rows(id)).map((row) => row.entry_id)).toEqual(["a", "b", "late", "new"]);
		// A late entry is listed; the counts take only what is newer than what was read.
		expect(await counted(id)).toBe(3);
	});

	it("reads at most five pages a scan, says it is behind, and reads the rest next", async () => {
		const many = Array.from({ length: 730 }, (_, n) =>
			token(`m${String(n).padStart(4, "0")}`, { time: ago(2 * DAY_MS - n * 1000) }),
		);
		const { fake, id } = await connect(many);
		expect(fake.auditQueries).toHaveLength(5);
		expect(await rows(id)).toHaveLength(500);
		expect((await view(id))?.behind).toBe(true);
		const next = await world.guard.db
			.prepare("SELECT next_scan_at FROM connection WHERE id = ?1")
			.bind(id)
			.first<{ next_scan_at: number }>();
		expect((next?.next_scan_at ?? 0) - Date.now()).toBeLessThanOrEqual(60 * MINUTE);
		await world.scanDue([id]);
		expect(await rows(id)).toHaveLength(730);
		expect((await view(id))?.behind).toBe(false);
		expect(await counted(id)).toBe(730);
		// The page shows the newest of them.
		expect((await view(id))?.changes).toHaveLength(50);
	});

	it("says the log was not read without the permission, never that nothing changed", async () => {
		const { fake, id } = await connect();
		expect(await view(id)).toMatchObject({ outcome: "forbidden", changes: [], products: [] });
		fake.auditLog = [token("t1")];
		await world.scanDue([id]);
		expect(await view(id)).toMatchObject({ outcome: "ok" });
		fake.auditLog = undefined;
		await world.scanDue([id]);
		const after = await view(id);
		// What was read stays; the page says the last read did not happen.
		expect(after?.outcome).toBe("forbidden");
		expect(after?.changes).toHaveLength(1);
	});

	it("deletes rows and counts after 90 days", async () => {
		const { id } = await connect([token("old"), token("kept", { time: ago(5 * MINUTE) })]);
		const long = Date.now() - 91 * DAY_MS;
		await world.guard.db
			.prepare(
				"UPDATE account_change SET happened_at = ?1 WHERE entry_id = 'old' AND connection_id = ?2",
			)
			.bind(long, id)
			.run();
		await world.guard.db
			.prepare(
				"INSERT INTO account_change_count SELECT connection_id, organization_id, product, ?1, 7 FROM account_change_count WHERE connection_id = ?2",
			)
			.bind(new Date(long).toISOString().slice(0, 10), id)
			.run();
		// What is past its time is not shown, before it is deleted too.
		expect((await view(id))?.changes).toHaveLength(1);
		expect(await counted(id)).toBe(2);
		await world.guard.runScheduled(0, "41 3 * * *", new Date());
		expect((await rows(id)).map((row) => row.entry_id)).toEqual(["kept"]);
		const days = await world.guard.db
			.prepare(
				"SELECT COUNT(*) AS n FROM account_change_count WHERE connection_id = ?1 AND count = 7",
			)
			.bind(id)
			.first<{ n: number }>();
		expect(days?.n).toBe(0);
	});
});
