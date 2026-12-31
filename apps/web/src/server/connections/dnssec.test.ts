import type { Dnssec, Zone } from "@gateweave/guard-scan";
import { describe, expect, it } from "vitest";
import {
	DNSSEC_CONCURRENCY,
	DNSSEC_DS_LEFT_KIND,
	DNSSEC_ERROR_KIND,
	DNSSEC_OFF_KIND,
	DNSSEC_PENDING_KIND,
	dnssecFinding,
	dnssecFingerprint,
	dnssecPrefix,
	firstZone,
	readConnectionDnssec,
} from "./dnssec";

const ACCOUNT = "023e105f4ecef8ad9ca31a8372d0c353";
const NOW = Date.parse("2026-12-18T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (ms: number) => new Date(NOW - ms).toISOString();

/** The address fetch was called with, whether it got a string, URL or Request. */
const fetchUrl = (input: RequestInfo | URL) =>
	typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
const ZONE: Zone = { id: "a".repeat(32), name: "shop.example", status: "active", plan: null };

const kindOf = (dnssec: Dnssec) => dnssecFinding(ACCOUNT, ZONE, dnssec, NOW)?.kind ?? null;

describe("dnssecFinding", () => {
	it("says nothing of an active zone", () => {
		expect(kindOf({ status: "active", modifiedOn: at(DAY) })).toBeNull();
	});

	it("reports disabled, with or without a date (never enabled, or deleted)", () => {
		expect(kindOf({ status: "disabled", modifiedOn: null })).toBe(DNSSEC_OFF_KIND);
		const found = dnssecFinding(ACCOUNT, ZONE, { status: "disabled", modifiedOn: at(DAY) }, NOW);
		expect(found).toMatchObject({
			kind: DNSSEC_OFF_KIND,
			severity: "low",
			subject: "shop.example",
			fingerprint: dnssecFingerprint(ACCOUNT, ZONE.id),
		});
	});

	it("reports pending only after more than 7 days, and only when its date is known", () => {
		expect(kindOf({ status: "pending", modifiedOn: at(7 * DAY) })).toBeNull();
		expect(kindOf({ status: "pending", modifiedOn: at(7 * DAY + 1) })).toBe(DNSSEC_PENDING_KIND);
		expect(kindOf({ status: "pending", modifiedOn: null })).toBeNull();
	});

	it("keeps pending-disabled apart from pending", () => {
		const found = dnssecFinding(
			ACCOUNT,
			ZONE,
			{ status: "pending-disabled", modifiedOn: at(8 * DAY) },
			NOW,
		);
		expect(found).toMatchObject({ kind: DNSSEC_DS_LEFT_KIND, severity: "moderate" });
		expect(kindOf({ status: "pending-disabled", modifiedOn: at(7 * DAY) })).toBeNull();
		expect(kindOf({ status: "pending-disabled", modifiedOn: at(7 * DAY + 1) })).toBe(
			DNSSEC_DS_LEFT_KIND,
		);
		expect(kindOf({ status: "pending-disabled", modifiedOn: null })).toBeNull();
	});

	it("reports an error state at once", () => {
		expect(kindOf({ status: "error", modifiedOn: null })).toBe(DNSSEC_ERROR_KIND);
	});
});

describe("firstZone", () => {
	it.each([50, 300, 1000])("covers %i zones in 13 daily tenths", (count) => {
		for (const start of [0, NOW, NOW + 137 * DAY]) {
			const seen = new Set<number>();
			for (let day = 0; day < 13; day++) {
				const first = firstZone(start + day * DAY, count);
				expect(Number.isInteger(first)).toBe(true);
				expect(first).toBeGreaterThanOrEqual(0);
				expect(first).toBeLessThan(count);
				for (let i = 0; i < count / 10; i++) seen.add((first + i) % count);
			}
			expect(seen.size).toBe(count);
		}
	});
});

describe("readConnectionDnssec", () => {
	it("has nothing to hold when there are no zones", async () => {
		expect(await readConnectionDnssec(ACCOUNT, "t", {}, [], NOW)).toEqual({
			outcome: "ok",
			findings: [],
			held: [],
		});
	});

	it("holds everything when the zones were not listed", async () => {
		expect(await readConnectionDnssec(ACCOUNT, "t", {}, null, NOW)).toEqual({
			outcome: null,
			findings: [],
			held: [dnssecPrefix(ACCOUNT)],
		});
	});

	it("holds only the zone it could not read", async () => {
		const other: Zone = { ...ZONE, id: "b".repeat(32), name: "blog.example" };
		const fetch = (async (input: RequestInfo | URL) =>
			fetchUrl(input).includes(ZONE.id)
				? new Response(null, { status: 403 })
				: Response.json({
						success: true,
						result: { status: "disabled", modified_on: null },
					})) as typeof globalThis.fetch;
		const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, [ZONE, other], NOW);
		expect(read.held).toEqual([dnssecFingerprint(ACCOUNT, ZONE.id)]);
		expect(read.findings.map((found) => found.subject)).toEqual(["blog.example"]);
		// Another zone was read, so the check is not off: it could not read them all.
		expect(read.outcome).toBe("partial");
	});

	it("says forbidden when no zone could be read", async () => {
		const fetch = (async () => new Response(null, { status: 403 })) as typeof globalThis.fetch;
		const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, [ZONE], NOW);
		expect(read).toEqual({
			outcome: "forbidden",
			findings: [],
			held: [dnssecFingerprint(ACCOUNT, ZONE.id)],
		});
	});

	it.each(["pending", "pending-disabled"])(
		"holds a %s zone whose date is not given, rather than close what is open",
		async (status) => {
			const fetch = (async () =>
				Response.json({
					success: true,
					result: { status, modified_on: null },
				})) as typeof globalThis.fetch;
			const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, [ZONE], NOW);
			expect(read).toEqual({
				outcome: "ok",
				findings: [],
				held: [dnssecFingerprint(ACCOUNT, ZONE.id)],
			});
		},
	);

	it("says ok when every zone was read", async () => {
		const fetch = (async () =>
			Response.json({
				success: true,
				result: { status: "active", modified_on: null },
			})) as typeof globalThis.fetch;
		const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, [ZONE], NOW);
		expect(read).toEqual({ outcome: "ok", findings: [], held: [] });
	});

	it.each([
		["a 503 before a 403", [503, 403]],
		["a 403 before a 503", [403, 503]],
	])("says forbidden after %s: a refusal says what to fix", async (_, statuses) => {
		const zones = statuses.map((_, at) => ({ ...ZONE, id: String(at + 1).repeat(32) }));
		const fetch = (async (input: RequestInfo | URL) => {
			const at = zones.findIndex((zone) => fetchUrl(input).includes(zone.id));
			return new Response(null, { status: statuses[at] });
		}) as typeof globalThis.fetch;
		const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, zones, NOW);
		expect(read.outcome).toBe("forbidden");
		expect(read.held).toHaveLength(2);
	});

	it("reads many zones a few at a time, every one of them", async () => {
		const zones = Array.from({ length: 200 }, (_, at) => ({
			...ZONE,
			id: at.toString(16).padStart(32, "0"),
			name: `z${at}.example`,
		}));
		expect(firstZone(NOW, zones.length)).toBeGreaterThan(0);
		let inFlight = 0;
		let most = 0;
		const fetch = (async () => {
			inFlight++;
			most = Math.max(most, inFlight);
			await new Promise((resolve) => setTimeout(resolve, 1));
			inFlight--;
			return Response.json({ success: true, result: { status: "disabled", modified_on: null } });
		}) as typeof globalThis.fetch;
		const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, zones, NOW);
		expect(read.outcome).toBe("ok");
		expect(read.findings.map((found) => found.subject)).toEqual(zones.map((zone) => zone.name));
		expect(most).toBeGreaterThan(1);
		expect(most).toBeLessThanOrEqual(DNSSEC_CONCURRENCY);
	});

	it("stops waiting on a zone that stalls, and holds it", async () => {
		const zones = Array.from({ length: 3 }, (_, at) => ({
			...ZONE,
			id: at.toString(16).padStart(32, "0"),
		}));
		// An upstream that never answers, until the request is called off.
		const fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
			new Promise<Response>((_, reject) => {
				init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
			})) as typeof globalThis.fetch;
		const started = Date.now();
		const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, zones, NOW, {
			concurrency: 2,
			budgetMs: 20,
		});
		expect(Date.now() - started).toBeLessThan(1_000);
		expect(read).toEqual({
			outcome: "unavailable",
			findings: [],
			held: zones.map((zone) => dnssecFingerprint(ACCOUNT, zone.id)),
		});
	});

	it("breaks ties between failures in list order even when the last zone goes first", async () => {
		const zones = [ZONE, { ...ZONE, id: "b".repeat(32) }];
		const fetch = (async (input: RequestInfo | URL) =>
			new Response(null, {
				status: fetchUrl(input).includes(ZONE.id) ? 429 : 503,
			})) as typeof globalThis.fetch;
		const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, zones, NOW + DAY);
		expect(firstZone(NOW + DAY, zones.length)).toBe(1);
		expect(read.outcome).toBe("rate_limited");
		expect(read.held).toEqual(zones.map((zone) => dnssecFingerprint(ACCOUNT, zone.id)));
	});

	it("starts a limited scan at a different zone the next day", async () => {
		const zones = Array.from({ length: 10 }, (_, at) => ({
			...ZONE,
			id: at.toString(16).padStart(32, "0"),
		}));
		const starts: number[] = [];
		for (const now of [NOW, NOW + DAY]) {
			const asked: number[] = [];
			const fetch = (async (input: RequestInfo | URL) => {
				asked.push(zones.findIndex((zone) => fetchUrl(input).includes(zone.id)));
				await new Promise((resolve) => setTimeout(resolve, 30));
				return Response.json({ success: true, result: { status: "active", modified_on: null } });
			}) as typeof globalThis.fetch;
			await readConnectionDnssec(ACCOUNT, "t", { fetch }, zones, now, {
				concurrency: 2,
				budgetMs: 10,
			});
			const first = firstZone(now, zones.length);
			expect(asked).toEqual([first, (first + 1) % zones.length]);
			starts.push(first);
		}
		expect(starts[0]).not.toBe(starts[1]);
	});

	it("holds the zones it had no time for, rather than judge them", async () => {
		const zones = Array.from({ length: 10 }, (_, at) => ({
			...ZONE,
			id: at.toString(16).padStart(32, "0"),
		}));
		let asked = 0;
		const fetch = (async () => {
			asked++;
			// Each answer takes longer than the whole budget, so only the first few are started.
			await new Promise((resolve) => setTimeout(resolve, 30));
			return Response.json({ success: true, result: { status: "disabled", modified_on: null } });
		}) as typeof globalThis.fetch;
		const read = await readConnectionDnssec(ACCOUNT, "t", { fetch }, zones, NOW, {
			concurrency: 2,
			budgetMs: 10,
		});
		expect(asked).toBe(2);
		expect(read.findings).toHaveLength(2);
		const first = firstZone(NOW, zones.length);
		const held = zones.filter((_, i) => i !== first && i !== (first + 1) % zones.length);
		expect(read.held).toEqual(held.map((zone) => dnssecFingerprint(ACCOUNT, zone.id)));
		expect(read.outcome).toBe("partial");
	});
});
