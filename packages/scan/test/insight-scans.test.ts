import { describe, expect, it } from "vitest";
import {
	INSIGHT_SCANS_PER_DAY,
	listInsightScans,
	nextInsightScanAt,
	startInsightScan,
	waitForInsightScan,
} from "../src/insight-scans";
import { fakeFetch, json } from "./fake-fetch";

const ACCOUNT = "023e105f4ecef8ad9ca31a8372d0c353";
const TOKEN = "test-token-that-must-not-leak";
const account = { accountId: ACCOUNT, token: TOKEN };
const SCANS = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/security-center/insights/scans`;
const HOUR = 60 * 60 * 1000;

function scans(
	list: { scan_id: string; started_at: string; status: string }[],
	quota = { used: list.length, available: INSIGHT_SCANS_PER_DAY - list.length },
) {
	return json({ success: true, errors: [], messages: [], result: { quota, scans: list } });
}

const refusal = (status: number) =>
	json(
		{ success: false, errors: [{ code: 10000, message: "no" }], messages: [], result: null },
		{
			status,
		},
	);

describe("startInsightScan", () => {
	it("starts a scan of the whole account with one POST and an empty body", async () => {
		const { fetch, requests } = fakeFetch(() =>
			json({ success: true, errors: [], messages: [], result: { scan_id: "scan-1" } }),
		);
		expect(await startInsightScan(account, { fetch })).toEqual({
			state: "started",
			scanId: "scan-1",
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]?.method).toBe("POST");
		expect(requests[0]?.url).toBe(SCANS);
		expect(await requests[0]?.text()).toBe("{}");
		expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
	});

	it("says the token may not start one when Cloudflare answers 403", async () => {
		const { fetch } = fakeFetch(() => refusal(403));
		expect(await startInsightScan(account, { fetch })).toEqual({ state: "forbidden" });
	});

	it("says the quota is spent on a 429, and asks only once", async () => {
		const { fetch, requests } = fakeFetch(() => refusal(429));
		expect(await startInsightScan(account, { fetch })).toEqual({ state: "quota_spent" });
		expect(requests).toHaveLength(1);
	});

	it("reports other failures as a state, never as an exception carrying the body", async () => {
		for (const [status, failure] of [
			[401, "unauthorized"],
			[500, "unavailable"],
		] as const) {
			const { fetch } = fakeFetch(() => refusal(status));
			expect(await startInsightScan(account, { fetch })).toEqual({ state: "failed", failure });
		}
		const { fetch } = fakeFetch(() => json({ success: true, result: {} }));
		expect(await startInsightScan(account, { fetch })).toEqual({
			state: "failed",
			failure: "invalid_response",
		});
	});

	it("refuses an account id that isn't one without asking", async () => {
		const { fetch, requests } = fakeFetch(() => refusal(500));
		expect(await startInsightScan({ accountId: "../zones", token: TOKEN }, { fetch })).toEqual({
			state: "failed",
			failure: "not_found",
		});
		expect(requests).toHaveLength(0);
	});
});

describe("listInsightScans", () => {
	it("reads the quota and the scans with a GET", async () => {
		const { fetch, requests } = fakeFetch(() =>
			scans([
				{ scan_id: "b", started_at: "2026-12-18T10:00:00Z", status: "in_progress" },
				{ scan_id: "a", started_at: "2026-12-18T09:00:00Z", status: "completed" },
				{ scan_id: "c", started_at: "not a date", status: "completed" },
				{ scan_id: "d", started_at: "2026-12-18T08:00:00Z", status: "queued" },
			]),
		);
		expect(await listInsightScans(account, { fetch })).toEqual({
			state: "ok",
			quota: { used: 4, available: 1 },
			scans: [
				{ scanId: "b", startedAt: Date.parse("2026-12-18T10:00:00Z"), status: "in_progress" },
				{ scanId: "a", startedAt: Date.parse("2026-12-18T09:00:00Z"), status: "completed" },
				// A status Cloudflare adds later is not taken for finished.
				{ scanId: "d", startedAt: Date.parse("2026-12-18T08:00:00Z"), status: "in_progress" },
			],
		});
		expect(requests[0]?.method).toBe("GET");
		expect(requests[0]?.url).toBe(SCANS);
	});

	it("reports a refusal as a state", async () => {
		const { fetch } = fakeFetch(() => refusal(403));
		expect(await listInsightScans(account, { fetch })).toEqual({
			state: "failed",
			failure: "forbidden",
		});
	});
});

describe("nextInsightScanAt", () => {
	const now = Date.parse("2026-12-18T12:00:00Z");
	const at = (hoursAgo: number) => ({
		scanId: `s${hoursAgo}`,
		startedAt: now - hoursAgo * HOUR,
		status: "completed" as const,
	});

	it("is now while scans are left", () => {
		expect(nextInsightScanAt({ quota: { used: 4, available: 1 }, scans: [at(1)] }, now)).toBe(now);
	});

	it("is when the oldest scan in the window is 24 hours old", () => {
		const read = { quota: { used: 5, available: 0 }, scans: [at(1), at(2), at(3), at(5), at(20)] };
		expect(nextInsightScanAt(read, now)).toBe(now + 4 * HOUR);
	});

	it("leaves out scans older than the window", () => {
		const read = {
			quota: { used: 5, available: 0 },
			scans: [at(1), at(2), at(3), at(5), at(20), at(30)],
		};
		expect(nextInsightScanAt(read, now)).toBe(now + 4 * HOUR);
	});

	it("does not guess when the scans that used the quota are not all listed", () => {
		expect(nextInsightScanAt({ quota: { used: 5, available: 0 }, scans: [at(1)] }, now)).toBeNull();
	});
});

describe("waitForInsightScan", () => {
	function clock() {
		let time = 0;
		return {
			now: () => time,
			sleep: async (ms: number) => {
				time += ms;
			},
		};
	}

	it("ends the pause between two looks when the caller's signal aborts", async () => {
		const { fetch, requests } = fakeFetch(() =>
			scans([{ scan_id: "mine", started_at: "2026-12-18T10:00:00Z", status: "in_progress" }]),
		);
		const caller = new AbortController();
		const began = Date.now();
		const waiting = waitForInsightScan(
			account,
			"mine",
			{ timeoutMs: 60_000, intervalMs: 30_000 },
			{ fetch, signal: caller.signal },
		);
		setTimeout(() => caller.abort(new Error("time is up")), 20);
		await expect(waiting).rejects.toThrow("time is up");
		expect(Date.now() - began).toBeLessThan(5_000);
		expect(requests).toHaveLength(1);
	});

	it("looks until the scan has finished", async () => {
		let looks = 0;
		const { fetch, requests } = fakeFetch(() => {
			looks++;
			return scans([
				{
					scan_id: "mine",
					started_at: "2026-12-18T10:00:00Z",
					status: looks < 3 ? "in_progress" : "completed",
				},
			]);
		});
		const result = await waitForInsightScan(
			account,
			"mine",
			{ timeoutMs: 60_000, intervalMs: 5_000, ...clock() },
			{ fetch },
		);
		expect(result.state).toBe("completed");
		expect(result.last?.quota).toEqual({ used: 1, available: 4 });
		expect(requests).toHaveLength(3);
		expect(requests.every((request) => request.method === "GET")).toBe(true);
	});

	it("says it is still running once the time is up, without starting anything", async () => {
		const { fetch, requests } = fakeFetch(() =>
			scans([{ scan_id: "mine", started_at: "2026-12-18T10:00:00Z", status: "in_progress" }]),
		);
		const result = await waitForInsightScan(
			account,
			"mine",
			{ timeoutMs: 20_000, intervalMs: 5_000, ...clock() },
			{ fetch },
		);
		expect(result.state).toBe("running");
		// At 0, 5, 10 and 15 s: a fifth would fall on the 20 s deadline.
		expect(requests).toHaveLength(4);
		expect(requests.every((request) => request.method === "GET")).toBe(true);
	});

	it("says unseen, not running, when the time is up and no read listed the scan", async () => {
		const { fetch, requests } = fakeFetch(() =>
			scans([{ scan_id: "other", started_at: "2026-12-18T10:00:00Z", status: "in_progress" }]),
		);
		const result = await waitForInsightScan(
			account,
			"mine",
			{ timeoutMs: 60_000, intervalMs: 5_000, ...clock() },
			{ fetch },
		);
		expect(result.state).toBe("unseen");
		expect(requests).toHaveLength(12);
	});

	it("stops at the first failed look and keeps what it last read", async () => {
		let looks = 0;
		const { fetch, requests } = fakeFetch(() =>
			++looks === 1
				? scans([{ scan_id: "mine", started_at: "2026-12-18T10:00:00Z", status: "in_progress" }])
				: refusal(429),
		);
		const result = await waitForInsightScan(
			account,
			"mine",
			{ timeoutMs: 60_000, intervalMs: 5_000, ...clock() },
			{ fetch },
		);
		expect(result).toMatchObject({ state: "failed", failure: "rate_limited" });
		expect(result.last?.quota).toEqual({ used: 1, available: 4 });
		expect(requests).toHaveLength(2);
	});
});
