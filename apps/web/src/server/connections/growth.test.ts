import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { utcDay } from "@gateweave/guard-scan";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startUpstreams } from "../../../test/upstreams";
import { createDb, type Database } from "../db";
import { readConnectionTraffic } from "./traffic";
import { trafficOf } from "./traffic-gateway";

// Rows D1 reads for one scan or page, which must not grow with the days stored.

const asked = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("../auth", () => ({
	get db() {
		return asked.db;
	},
}));
vi.mock("../access", () => ({ currentMember: async () => null }));

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const ago = (days: number) => utcDay(NOW - days * DAY);

describe("the traffic counts", () => {
	const mf = new Miniflare(
		convertV4MiniflareOptions({
			modules: true,
			script: "export default {}",
			d1Databases: { DB: "growth" },
		}),
	);
	const upstream = startUpstreams();
	const account = "11111111111111111111111111111111";
	const token = "cfut_growth_0000000000000000000000000000";
	let raw: D1Database;
	let db: Database;
	let rows = 0;
	let writes: string[] = [];

	const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const answer = upstream.hosts[new URL(request.url).host];
		if (!answer) throw new Error("No such host");
		return answer(request);
	}) as typeof globalThis.fetch;
	const options = {
		fetch,
		apiUrls: { cloudflare: upstream.settings.CLOUDFLARE_API_URL as string },
	};

	/** D1, counting the rows that the statements sent through it read. */
	function counting(source: D1Database): D1Database {
		const made = new WeakMap<object, D1PreparedStatement>();
		const add = (result: { meta?: { rows_read?: number } }) => {
			rows += result.meta?.rows_read ?? 0;
		};
		const watched = (statement: D1PreparedStatement, query: string): D1PreparedStatement => {
			const proxy = {
				bind: (...values: unknown[]) => watched(statement.bind(...values), query),
				all: async () => {
					const result = await statement.all();
					add(result);
					return result;
				},
				run: async () => {
					const result = await statement.run();
					add(result);
					return result;
				},
				first: () => statement.first(),
				raw: () => statement.raw(),
			} as unknown as D1PreparedStatement;
			made.set(proxy, statement);
			return proxy;
		};
		return {
			prepare: (query: string) => watched(source.prepare(query), query),
			batch: async (statements: D1PreparedStatement[]) => {
				const real = statements.map((statement) => made.get(statement) ?? statement);
				writes.push(String(real.length));
				const results = await source.batch(real);
				results.forEach(add);
				return results;
			},
		} as unknown as D1Database;
	}

	beforeAll(async () => {
		raw = (await mf.getD1Database("DB")) as unknown as D1Database;
		const folder = join(import.meta.dirname, "../../../migrations");
		for (const file of readdirSync(folder)
			.filter((name) => name.endsWith(".sql"))
			.sort()) {
			for (const statement of readFileSync(join(folder, file), "utf8").split(
				"--> statement-breakpoint",
			)) {
				if (statement.replace(/^\s*--.*$/gm, "").trim()) await raw.prepare(statement).run();
			}
		}
		await raw
			.prepare(
				"INSERT INTO organization (id, name, slug, created_at) VALUES ('org', 'Org', 'org', 0)",
			)
			.run();
		await raw
			.prepare(
				"INSERT INTO connection (id, organization_id, kind, target, name, token_sealed, token_hint, added_by, added_at, next_scan_at) VALUES ('con', 'org', 'cloudflare', ?1, 'C', 'x', 'x', 'u', 0, 0)",
			)
			.bind(account)
			.run();
		db = createDb(counting(raw));
		upstream.addAccount(account, token);
	});

	afterAll(async () => {
		await mf.dispose();
	});

	const store = (zone: string, dimension: string, day: string, keys: number) =>
		raw
			.prepare(
				`WITH RECURSIVE row(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM row WHERE n < ?4)
				INSERT OR IGNORE INTO traffic_count (connection_id, organization_id, zone_id, day, dimension, key, action, source, count)
				SELECT 'con', 'org', ?1, ?3, ?2, 'k' || n, 'block', 'firewallCustom', 1 FROM row`,
			)
			.bind(zone, dimension, day, keys)
			.run();

	const scan = async () => {
		rows = 0;
		writes = [];
		const read = await readConnectionTraffic(
			db,
			{ id: "con", organization_id: "org", target: account },
			token,
			options,
			NOW,
		);
		await db.$client.batch(read.statements);
		return read;
	};

	it("does not read a connection's old counts on a scan", async () => {
		const zone = upstream.addZone(account, "grow.example");
		await scan();
		const few = rows;
		for (let back = 20; back < 80; back++) await store(zone.id, "host", ago(back), 50);
		await scan();
		// 3,000 more rows are stored, none of them of a day the scan looks at.
		expect(rows).toBeLessThan(few + 100);
	});

	it("still deletes old days and the counts of a zone that left", async () => {
		const zone = upstream.accounts.get(account)?.zones[0];
		if (!zone) throw new Error("No zone");
		await store(zone.id, "host", ago(91), 2);
		await store("left", "host", ago(2), 2);
		await raw
			.prepare(
				"INSERT INTO traffic_zone (connection_id, organization_id, zone_id, name, seen_at) VALUES ('con', 'org', 'left', 'left.example', 0)",
			)
			.run();
		await scan();
		const left = await raw
			.prepare("SELECT COUNT(*) AS n FROM traffic_count WHERE zone_id = 'left' OR day <= ?1")
			.bind(ago(91))
			.first<{ n: number }>();
		expect(left?.n).toBe(0);
		const zones = await raw
			.prepare("SELECT COUNT(*) AS n FROM traffic_zone WHERE zone_id = 'left'")
			.first<{ n: number }>();
		expect(zones?.n).toBe(0);
	});

	it("does not read the other dimensions' old rows for the Traffic page", async () => {
		asked.db = db;
		const member = { membership: { workspaceId: "org" } } as Parameters<typeof trafficOf>[0];
		const page = async () => {
			rows = 0;
			await trafficOf(member, NOW);
			return rows;
		};
		const few = await page();
		for (let back = 10; back < 60; back++) await store("other", "rule", ago(back), 100);
		// 5,000 more rule rows of older days: the page wants yesterday's rules only.
		expect(await page()).toBeLessThan(few + 100);
	});
});
