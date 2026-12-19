import { utcDay } from "@gateweave/guard-scan";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudflareToken, startWorld, type World } from "./connections-world";

let accounts = 0;
/** A Cloudflare account id of its own, so each test connects without meeting another's. */
const nextAccount = () => (0xa00 + ++accounts).toString(16).padStart(32, "d");

describe("DNSSEC of an account's zones", () => {
	let world: World;
	beforeAll(async () => {
		world = await startWorld();
	});
	afterAll(async () => {
		await world?.dispose();
	});

	it("finds a zone with DNSSEC off, keeps it open while unread, and closes it once on", async () => {
		const account = nextAccount();
		const token = cloudflareToken(80);
		world.upstream.addAccount(account, token);
		const off = world.upstream.addZone(account, "off.example", {
			dnssec: { status: "disabled", modified_on: null },
		});
		world.upstream.addZone(account, "on.example", {
			dnssec: { status: "active", modified_on: "2026-01-01T00:00:00Z" },
		});
		// No DNS › Read on this one: nothing is said of it.
		world.upstream.addZone(account, "unread.example");
		const { connection } = await world.connectCloudflare(account, token);

		const dnssec = async () =>
			(await world.findingRows(connection.id)).filter((row) => row.kind.startsWith("dnssec"));
		expect(await dnssec()).toMatchObject([
			{
				kind: "dnssec_off",
				severity: "low",
				subject: "off.example",
				title: "DNSSEC is off for off.example",
				resolved_at: null,
			},
		]);

		// A read that fails judges nothing for that zone: the finding stays open.
		off.dnssecStatus = 503;
		await world.scanDue([connection.id]);
		expect((await dnssec())[0]?.resolved_at).toBeNull();

		off.dnssecStatus = undefined;
		off.dnssec = { status: "active", modified_on: new Date().toISOString() };
		await world.scanDue([connection.id]);
		expect((await dnssec())[0]?.resolved_at).not.toBeNull();
	});

	it("keeps a pending zone open when its date is malformed, and says when the check is off", async () => {
		const account = nextAccount();
		const token = cloudflareToken(81);
		world.upstream.addAccount(account, token);
		const pending = world.upstream.addZone(account, "pending.example", {
			dnssec: { status: "pending", modified_on: "2026-01-01T00:00:00Z" },
		});
		const { connection } = await world.connectCloudflare(account, token);
		const open = async () =>
			(await world.findingRows(connection.id)).filter(
				(row) => row.kind.startsWith("dnssec") && row.resolved_at === null,
			);
		expect((await open()).map((row) => row.kind)).toEqual(["dnssec_pending"]);
		expect(await world.dnssecOutcome(connection.id)).toBe("ok");

		// A date Guard cannot read would make the zone look too new to report; it judges nothing.
		pending.dnssec = { status: "pending", modified_on: "last week" };
		await world.scanDue([connection.id]);
		expect((await open()).map((row) => row.kind)).toEqual(["dnssec_pending"]);
		expect(await world.dnssecOutcome(connection.id)).toBe("invalid_response");

		// The date gone, the zone cannot be aged: the finding stays open, it is not closed.
		pending.dnssec = { status: "pending", modified_on: null };
		await world.scanDue([connection.id]);
		expect((await open()).map((row) => row.kind)).toEqual(["dnssec_pending"]);
		const pendingRow = (await open())[0];

		// Without DNS › Read, the finding stays and the connection page says the check is off.
		pending.dnssec = undefined;
		await world.scanDue([connection.id]);
		expect((await open()).map((row) => row.kind)).toEqual(["dnssec_pending"]);
		expect(await world.dnssecOutcome(connection.id)).toBe("forbidden");
		const page = await world.page(`/${world.slug}/connections`);
		expect(page.text).toContain("Zone › DNS › Read is missing, so this check is off");

		// Turned on at last, the same row closes.
		pending.dnssec = { status: "active", modified_on: new Date().toISOString() };
		await world.scanDue([connection.id]);
		expect(await open()).toEqual([]);
		const rows = (await world.findingRows(connection.id)).filter((row) =>
			row.kind.startsWith("dnssec"),
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ id: pendingRow?.id });
		expect(rows[0]?.resolved_at).not.toBeNull();
	});

	it("holds an undated pending-disabled zone, closes it once fixed, and reopens the same row", async () => {
		const account = nextAccount();
		const token = cloudflareToken(83);
		world.upstream.addAccount(account, token);
		const zone = world.upstream.addZone(account, "left.example", {
			dnssec: { status: "pending-disabled", modified_on: "2026-01-01T00:00:00Z" },
		});
		const { connection } = await world.connectCloudflare(account, token);
		const rows = async () =>
			(await world.findingRows(connection.id)).filter((row) => row.kind.startsWith("dnssec"));
		const [first] = await rows();
		expect(first).toMatchObject({ kind: "dnssec_ds_left", resolved_at: null });

		// The date left out altogether, not null: still held, still open.
		zone.dnssec = { status: "pending-disabled" } as { status: string; modified_on: null };
		await world.scanDue([connection.id]);
		expect((await rows())[0]?.resolved_at).toBeNull();

		// DNSSEC turned back on, so nothing is left at the registrar: fixed, the row closes.
		zone.dnssec = { status: "active", modified_on: new Date().toISOString() };
		await world.scanDue([connection.id]);
		expect((await rows())[0]?.resolved_at).not.toBeNull();

		// Left again: the same row opens again, never a second one.
		zone.dnssec = { status: "pending-disabled", modified_on: "2026-01-01T00:00:00Z" };
		await world.scanDue([connection.id]);
		const again = await rows();
		expect(again).toHaveLength(1);
		expect(again[0]).toMatchObject({ id: first?.id, kind: "dnssec_ds_left", resolved_at: null });
	});

	it("keeps a later page's finding open when the zone list's pages and count disagree", async () => {
		const account = nextAccount();
		const token = cloudflareToken(84);
		const fake = world.upstream.addAccount(account, token);
		// 50 zones fill the first page; the one with DNSSEC off is the 51st, on the second.
		for (let at = 0; at < 50; at++) {
			world.upstream.addZone(account, `fine${at}.example`, {
				dnssec: { status: "active", modified_on: "2026-01-01T00:00:00Z" },
			});
		}
		world.upstream.addZone(account, "later.example", {
			dnssec: { status: "disabled", modified_on: null },
		});
		const { connection } = await world.connectCloudflare(account, token);
		const open = async () =>
			(await world.findingRows(connection.id)).filter(
				(row) => row.kind.startsWith("dnssec") && row.resolved_at === null,
			);
		expect((await open()).map((row) => row.subject)).toEqual(["later.example"]);

		// The first page says the list is 50 zones long, and also two pages: it cannot be both.
		fake.zonesInfo = { total_count: 50, total_pages: 2 };
		await world.scanDue([connection.id]);
		expect((await open()).map((row) => row.subject)).toEqual(["later.example"]);
	});

	it("keeps a zone's finding and stored traffic when its status is not one Cloudflare names", async () => {
		const account = nextAccount();
		const token = cloudflareToken(85);
		world.upstream.addAccount(account, token);
		const zone = world.upstream.addZone(account, "odd.example", {
			dnssec: { status: "disabled", modified_on: null },
		});
		// Real counts to keep: what the WAF blocked on each of the last days.
		for (let back = 1; back <= 3; back++) {
			zone.days[utcDay(Date.now() - back * 86_400_000)] = {
				actions: [{ action: "block", source: "firewallCustom", count: 10 * back }],
				countries: [{ name: "US", action: "block", count: 10 * back }],
				hosts: [{ name: zone.name, action: "block", count: 10 * back }],
			};
		}
		const { connection } = await world.connectCloudflare(account, token);
		const open = async () =>
			(await world.findingRows(connection.id)).filter(
				(row) => row.kind.startsWith("dnssec") && row.resolved_at === null,
			);
		expect(await open()).toHaveLength(1);
		const zonesBefore = await world.trafficZones(connection.id);
		const countsBefore = await world.trafficRows(connection.id);
		expect(zonesBefore.map((row) => row.name)).toEqual(["odd.example"]);
		expect(countsBefore.length).toBeGreaterThan(0);
		expect(countsBefore.some((row) => row.count === 30)).toBe(true);

		// "active " is not "active": read as not active, the zone would drop out of the scan.
		zone.status = "active ";
		await world.scanDue([connection.id]);
		expect(await open()).toHaveLength(1);
		expect(await world.trafficZones(connection.id)).toEqual(zonesBefore);
		expect(await world.trafficRows(connection.id)).toEqual(countsBefore);
	});

	it("says it could not read every zone when the token covers only some", async () => {
		const account = nextAccount();
		const token = cloudflareToken(82);
		world.upstream.addAccount(account, token);
		world.upstream.addZone(account, "read.example", {
			dnssec: { status: "active", modified_on: "2026-01-01T00:00:00Z" },
		});
		world.upstream.addZone(account, "unread.example");
		const { connection } = await world.connectCloudflare(account, token);
		expect(await world.dnssecOutcome(connection.id)).toBe("partial");
		const page = await world.page(`/${world.slug}/connections`);
		expect(page.text).toContain("Guard could not read every zone");
	});
});
