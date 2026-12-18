import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudflareScanFirst } from "./cloudflare-scan";

const ACCOUNT = "023e105f4ecef8ad9ca31a8372d0c353";
const account = { accountId: ACCOUNT, token: "test-token" };
// Answers that settle the step before its time is up: the minute is there so that no runner, however
// slow, ends it first. The tests that need the time to run out move it themselves, below.
const quick = { timeoutMs: 60_000, intervalMs: 1, sleep: async () => {} };

type Answer = Response | "stall" | "stall-body";

/**
 * Answers Cloudflare's requests in order. "stall" never answers until the request is aborted, and
 * "stall-body" answers 200 with a body that never ends until then.
 */
function cloudflare(...answers: Answer[]) {
	const seen: string[] = [];
	const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		seen.push(request.method);
		const answer = answers.shift();
		if (answer === undefined) throw new Error(`no answer left for ${request.method}`);
		const signal = init?.signal;
		if (answer === "stall") {
			return new Promise<Response>((_, reject) => {
				signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
			});
		}
		if (answer === "stall-body") {
			const body = new ReadableStream({
				start(controller) {
					controller.enqueue(new TextEncoder().encode('{"success":true,'));
					signal?.addEventListener("abort", () => controller.error(signal.reason), {
						once: true,
					});
				},
			});
			return new Response(body, { headers: { "content-type": "application/json" } });
		}
		return answer;
	}) as typeof globalThis.fetch;
	return { fetch, seen };
}

const ok = (result: unknown) => Response.json({ success: true, errors: [], messages: [], result });
const refusal = (status: number) =>
	Response.json({ success: false, errors: [], messages: [], result: null }, { status });
const list = (
	used: number,
	scans: { scan_id: string; started_at: string; status: string }[] = [],
) => ok({ quota: { used, available: 5 - used }, scans });
const startedNow = (status = "in_progress") => [
	{ scan_id: "scan-1", started_at: new Date().toISOString(), status },
];

describe("cloudflareScanFirst", () => {
	it("starts a scan, waits for it, and shows the quota as read after the start", async () => {
		const { fetch, seen } = cloudflare(
			list(1),
			ok({ scan_id: "scan-1" }),
			list(2, startedNow("completed")),
		);
		expect(await cloudflareScanFirst(account, { fetch }, quick)).toMatchObject({
			state: "completed",
			quota: { used: 2, available: 3 },
		});
		expect(seen).toEqual(["GET", "POST", "GET"]);
	});

	it("shows no quota after a 429 when the read after it fails", async () => {
		const { fetch, seen } = cloudflare(list(4), refusal(429), refusal(503));
		expect(await cloudflareScanFirst(account, { fetch }, quick)).toEqual({
			state: "quota_spent",
			quota: null,
		});
		expect(seen).toEqual(["GET", "POST", "GET"]);
	});

	it("shows no quota after a 429 when the read after it still has scans left", async () => {
		const { fetch } = cloudflare(list(4), refusal(429), list(4));
		expect(await cloudflareScanFirst(account, { fetch }, quick)).toEqual({
			state: "quota_spent",
			quota: null,
		});
	});

	it("shows the read after a 429 when it agrees the quota is spent", async () => {
		const { fetch } = cloudflare(list(4), refusal(429), list(5));
		expect(await cloudflareScanFirst(account, { fetch }, quick)).toMatchObject({
			state: "quota_spent",
			quota: { used: 5, available: 0 },
		});
	});

	it("starts nothing when the list itself is rate limited", async () => {
		const { fetch, seen } = cloudflare(refusal(429));
		expect(await cloudflareScanFirst(account, { fetch }, quick)).toEqual({
			state: "failed",
			quota: null,
		});
		expect(seen).toEqual(["GET"]);
	});

	it("says a start it could not follow is unconfirmed, with no count from before it", async () => {
		const { fetch, seen } = cloudflare(list(2), ok({ scan_id: "scan-1" }), refusal(503));
		expect(await cloudflareScanFirst(account, { fetch }, quick)).toEqual({
			state: "unconfirmed",
			quota: null,
		});
		expect(seen).toEqual(["GET", "POST", "GET"]);
	});

	it("says running when a look saw the scan running before a later look failed", async () => {
		const { fetch } = cloudflare(
			list(2),
			ok({ scan_id: "scan-1" }),
			list(3, startedNow()),
			refusal(503),
		);
		expect(await cloudflareScanFirst(account, { fetch }, quick)).toMatchObject({
			state: "running",
			quota: { used: 3, available: 2 },
		});
	});

	it("shows no quota when a start failed, since it may have been counted", async () => {
		const { fetch } = cloudflare(list(2), refusal(500));
		expect(await cloudflareScanFirst(account, { fetch }, quick)).toEqual({
			state: "failed",
			quota: null,
		});
	});

	describe("a list that answers without the scan", () => {
		// Codex's case: a minute on a fake clock, 5 s a look, every look a success that never lists it.
		function minute() {
			let time = Date.parse("2026-12-18T20:00:00Z");
			return {
				timeoutMs: 60_000,
				intervalMs: 5_000,
				now: () => time,
				sleep: async (ms: number) => {
					time += ms;
				},
			};
		}
		const lagging = (scans: { scan_id: string; started_at: string; status: string }[]) => {
			const answers: Answer[] = [list(4), ok({ scan_id: "scan-1" })];
			for (let i = 0; i < 13; i++) answers.push(list(4, scans));
			return cloudflare(...answers);
		};

		it("says unconfirmed with no count after a start it never sees", async () => {
			const { fetch, seen } = lagging([]);
			expect(await cloudflareScanFirst(account, { fetch }, minute())).toEqual({
				state: "unconfirmed",
				quota: null,
			});
			expect(seen.filter((method) => method === "POST")).toHaveLength(1);
		});

		it("says unconfirmed when the list holds only another scan", async () => {
			const { fetch } = lagging([
				{ scan_id: "scan-0", started_at: "2026-12-17T20:00:00Z", status: "completed" },
			]);
			expect(await cloudflareScanFirst(account, { fetch }, minute())).toEqual({
				state: "unconfirmed",
				quota: null,
			});
		});

		it("says running when the list holds this scan in progress", async () => {
			const answers: Answer[] = [list(4), ok({ scan_id: "scan-1" })];
			for (let i = 0; i < 13; i++) answers.push(list(5, startedNow()));
			const { fetch } = cloudflare(...answers);
			expect(await cloudflareScanFirst(account, { fetch }, minute())).toMatchObject({
				state: "running",
				quota: { used: 5, available: 0 },
			});
		});
	});

	describe("within its time", () => {
		// The time is the test's: the deadline, the pauses and Date.now move only when it says, so
		// a slow runner cannot end the minute early, and a deadline that never fires hangs the test.
		const minute = { timeoutMs: 60_000, intervalMs: 5_000 };
		beforeEach(() => {
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		/** Runs the step while moving the clock on by the whole minute; says how much passed. */
		async function overAMinute(fetch: typeof globalThis.fetch) {
			const began = Date.now();
			const scan = cloudflareScanFirst(account, { fetch }, minute);
			await vi.advanceTimersByTimeAsync(minute.timeoutMs);
			return { result: await scan, took: Date.now() - began };
		}

		it("ends a list read that stalls, and starts nothing", async () => {
			const { fetch, seen } = cloudflare("stall");
			expect(await overAMinute(fetch)).toEqual({
				result: { state: "failed", quota: null },
				took: 60_000,
			});
			expect(seen).toEqual(["GET"]);
		});

		it("ends a start that stalls as unconfirmed", async () => {
			const { fetch, seen } = cloudflare(list(1), "stall");
			expect((await overAMinute(fetch)).result).toEqual({ state: "unconfirmed", quota: null });
			expect(seen).toEqual(["GET", "POST"]);
		});

		it("ends a look whose body stalls as unconfirmed", async () => {
			const { fetch, seen } = cloudflare(list(1), ok({ scan_id: "scan-1" }), "stall-body");
			expect((await overAMinute(fetch)).result).toEqual({ state: "unconfirmed", quota: null });
			expect(seen).toEqual(["GET", "POST", "GET"]);
		});

		it("stops waiting on a scan that keeps running when its time is up", async () => {
			const answers: Answer[] = [list(1), ok({ scan_id: "scan-1" })];
			for (let i = 0; i < 20; i++) answers.push(list(2, startedNow()));
			const { fetch, seen } = cloudflare(...answers);
			expect((await overAMinute(fetch)).result).toMatchObject({
				state: "running",
				quota: { used: 2 },
			});
			// A look at the start, then one every 5 s while the next would still fit in the minute.
			expect(seen.filter((method) => method === "GET")).toHaveLength(1 + 12);
		});
	});

	it("passes on an abort of the caller's own signal", async () => {
		const { fetch } = cloudflare("stall");
		const caller = new AbortController();
		const scan = cloudflareScanFirst(account, { fetch, signal: caller.signal }, quick);
		caller.abort(new Error("caller gave up"));
		await expect(scan).rejects.toThrow("caller gave up");
	});
});
