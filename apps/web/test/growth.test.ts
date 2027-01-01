import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tokenPlace } from "../src/server/connections/tokens";
import { isSealer, sealerFor } from "../src/server/secrets";
import { HOURLY, startWorld, type World } from "./connections-world";

// What must not grow with the data: the queries and emails of one hourly run.

const DAY = 24 * 60 * 60 * 1000;
/** `DIGESTS_PER_RUN` of notifications/send.ts, which only a Worker can load. */
const DIGESTS_PER_RUN = 20;

describe("an hourly run", () => {
	let world: World;

	beforeAll(async () => {
		world = await startWorld({ scheduledClock: true });
	});

	afterAll(async () => {
		await world?.guard.dispose();
	});

	it("stops taking scans before D1's queries run out, and takes the rest next", async () => {
		// Written as connecting would leave them: 40 presses would meet the limit on tokens tried.
		const sealer = await sealerFor({ SECRETS_KEY: world.key }, world.workspaceId);
		if (!isSealer(sealer)) throw new Error("No sealer");
		const ids: string[] = [];
		for (let n = 1; n <= 40; n++) {
			const account = n.toString(16).padStart(32, "a");
			const token = `cfut_growth_${String(n).padStart(28, "0")}`;
			// Enough findings that a scan writes them in several statements, as a large account's does.
			const insights = Array.from({ length: 900 }, (_, at) => ({
				id: `i${n}-${at}`,
				issue_class: "dmarc",
				subject: `h${at}.z${n}.example`,
			}));
			world.upstream.addAccount(account, token, insights);
			world.upstream.addZone(account, `z${n}.example`);
			const id = crypto.randomUUID();
			ids.push(id);
			await world.guard.db
				.prepare(
					"INSERT INTO connection (id, organization_id, kind, target, name, token_sealed, token_hint, added_by, added_at, next_scan_at) VALUES (?1, ?2, 'cloudflare', ?3, ?3, ?4, 'x', ?5, 0, 0)",
				)
				.bind(
					id,
					world.workspaceId,
					account,
					await sealer.seal(tokenPlace(id), token),
					world.owner.userId,
				)
				.run();
		}
		const waiting = async () =>
			(
				await world.guard.db
					.prepare("SELECT COUNT(*) AS n FROM connection WHERE next_scan_at = 0")
					.first<{ n: number }>()
			)?.n ?? 0;
		await world.guard.db.prepare("UPDATE connection SET next_scan_at = 0").run();
		const at = new Date();
		if (at.getUTCDay() === 1) at.setUTCDate(at.getUTCDate() + 1);

		await world.guard.runScheduled(0, HOURLY, at);
		const left = await waiting();
		expect(left).toBeGreaterThan(0);
		// 240 connections a day need 10 an hour.
		expect(ids.length - left).toBeGreaterThanOrEqual(10);
		expect(world.guard.logs.map((log) => log.message)).toContain(
			`scans: 40 were due, ${40 - left} were taken`,
		);

		await world.guard.runScheduled(0, HOURLY, at);
		expect(await waiting()).toBe(0);
	}, 120_000);

	it("makes a set number of weekly summaries, and the rest an hour later", async () => {
		const workspaces = DIGESTS_PER_RUN + 5;
		const db = world.guard.db;
		await db.prepare("DELETE FROM connection").run();
		for (let n = 0; n < workspaces; n++) {
			const id = `digest-${n}`;
			// An owner each: one address is only sent so much mail in an hour.
			await db.batch([
				db
					.prepare(
						"INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, ?1, ?1 || '@example.com', 1, 0, 0)",
					)
					.bind(id),
				db
					.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?1, ?1, ?1, 0)")
					.bind(id),
				db
					.prepare(
						"INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?1, ?1, ?2, 'owner', 0)",
					)
					.bind(id, id),
				db
					.prepare(
						"INSERT INTO connection (id, organization_id, kind, target, name, token_sealed, token_hint, added_by, added_at, next_scan_at) VALUES (?1, ?1, 'cloudflare', ?1, 'C', 'x', 'x', ?3, 0, ?2)",
					)
					.bind(id, Date.now() + 30 * DAY, id),
			]);
		}
		const monday = new Date();
		monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
		monday.setUTCHours(8, 0, 0, 0);
		const summaries = async () =>
			(await world.guard.emails()).filter((email) => /week/i.test(email.subject)).length;

		await world.guard.runScheduled(0, HOURLY, monday);
		expect(await summaries()).toBe(DIGESTS_PER_RUN);
		await world.guard.runScheduled(0, HOURLY, new Date(monday.getTime() + 60 * 60 * 1000));
		expect(await summaries()).toBe(workspaces);
	}, 60_000);

	it("gives a summary's week back when it could not be made", async () => {
		const db = world.guard.db;
		const monday = new Date();
		monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7) + 7);
		monday.setUTCHours(8, 0, 0, 0);
		const taken = async () =>
			(
				await db
					.prepare(
						"SELECT COUNT(*) AS n FROM notification_log WHERE kind = 'digest' AND sent_at = ?1",
					)
					.bind(monday.getTime())
					.first<{ n: number }>()
			)?.n;

		await db.prepare("ALTER TABLE traffic_zone RENAME TO traffic_zone_away").run();
		try {
			await world.guard.runScheduled(0, HOURLY, monday);
		} finally {
			await db.prepare("ALTER TABLE traffic_zone_away RENAME TO traffic_zone").run();
		}
		expect(await taken()).toBe(0);
	}, 60_000);
});
