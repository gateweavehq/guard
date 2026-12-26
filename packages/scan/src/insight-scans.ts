import * as v from "valibot";
import { CLOUDFLARE_API, isAccountId } from "./cloudflare";
import { UpstreamError, type UpstreamFailure } from "./errors";
import { apiBase, type FetchOptions, readJson, send } from "./http";
import { nonNegativeInteger } from "./validation";

// Cloudflare's on-demand Security Insights scan. On its own schedule Cloudflare refreshes an
// account's insights every few days (every 7 on Free), so reading them again right after a fix
// shows the problem as still there. Starting Cloudflare's own scan first, waiting for it, then
// reading is what lets "Scan now" show a fix within minutes.
//
// The account-level start is the one Guard uses. Cloudflare's documentation gives it to Account ›
// Security Center Insights › Edit, a write permission Guard does not ask for, and a read token is
// refused with 403 (seen on production on 2026-12-18). So every answer here is a typed outcome
// rather than an exception: a refusal is a state the page explains, never a reason to ask for more
// access by itself.
//
// Starting a scan changes no setting, rule or record in the account; it spends one of the
// account's 5 on-demand scans in a rolling 24 hours, which Cloudflare enforces. Guard never starts
// one again by itself after Cloudflare said the quota is spent.

/** Cloudflare's limit: on-demand scans per account in a rolling 24 hours, account and zone alike. */
export const INSIGHT_SCANS_PER_DAY = 5;
const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface InsightScanQuota {
	readonly used: number;
	readonly available: number;
}

export interface InsightScan {
	readonly scanId: string;
	/** When it started, in milliseconds since the epoch. */
	readonly startedAt: number;
	readonly status: "in_progress" | "completed";
}

export interface InsightScans {
	readonly quota: InsightScanQuota;
	/** The most recent scans, at most 5, newest first as Cloudflare sends them. */
	readonly scans: readonly InsightScan[];
}

/** What asking Cloudflare to start a scan came to. */
export type InsightScanStart =
	| { readonly state: "started"; readonly scanId: string }
	/** The token may not start one: Cloudflare answered 403. */
	| { readonly state: "forbidden" }
	/** The account's on-demand scans for the last 24 hours are spent: Cloudflare answered 429. */
	| { readonly state: "quota_spent" }
	| { readonly state: "failed"; readonly failure: UpstreamFailure };

/** What listing the account's recent scans came to. */
export type InsightScansRead =
	| ({ readonly state: "ok" } & InsightScans)
	| { readonly state: "failed"; readonly failure: UpstreamFailure };

const envelope = <T extends v.GenericSchema>(result: T) =>
	v.object({ success: v.literal(true), result });

const startResponse = envelope(
	v.object({ scan_id: v.pipe(v.string(), v.minLength(1), v.maxLength(200)) }),
);

const scansResponse = envelope(
	v.object({
		quota: v.object({
			used: nonNegativeInteger,
			available: nonNegativeInteger,
		}),
		scans: v.array(
			v.object({
				scan_id: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
				started_at: v.string(),
				status: v.string(),
			}),
		),
	}),
);

interface Account {
	readonly accountId: string;
	readonly token: string;
}

function scansUrl(account: Account, options: FetchOptions): string {
	if (!isAccountId(account.accountId)) {
		throw new UpstreamError("cloudflare", "not_found", "That is not a Cloudflare account id");
	}
	return `${apiBase(options, "cloudflare", CLOUDFLARE_API)}/accounts/${account.accountId}/security-center/insights/scans`;
}

/** A failure of ours to report, never one to throw past the caller: aborts still throw. */
function failureOf(error: unknown, options: FetchOptions): UpstreamFailure {
	if (options.signal?.aborted) throw error;
	if (error instanceof UpstreamError) return error.failure;
	return "invalid_response";
}

/**
 * Asks Cloudflare to scan the whole account now, every issue type. One request, never repeated
 * here: a 429 is the quota, and trying again would only be refused again.
 */
export async function startInsightScan(
	account: Account,
	options: FetchOptions = {},
): Promise<InsightScanStart> {
	try {
		const response = await send(
			"cloudflare",
			scansUrl(account, options),
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${account.token}`,
					Accept: "application/json",
					"Content-Type": "application/json",
				},
				body: "{}",
			},
			options,
		);
		const { result } = await readJson("cloudflare", response, startResponse);
		return { state: "started", scanId: result.scan_id };
	} catch (error) {
		const failure = failureOf(error, options);
		if (failure === "forbidden") return { state: "forbidden" };
		if (failure === "rate_limited") return { state: "quota_spent" };
		return { state: "failed", failure };
	}
}

/** The account's recent on-demand scans and what is left of its quota. */
export async function listInsightScans(
	account: Account,
	options: FetchOptions = {},
): Promise<InsightScansRead> {
	try {
		const response = await send(
			"cloudflare",
			scansUrl(account, options),
			{ headers: { Authorization: `Bearer ${account.token}`, Accept: "application/json" } },
			options,
		);
		const { result } = await readJson("cloudflare", response, scansResponse);
		const scans: InsightScan[] = [];
		for (const scan of result.scans) {
			const startedAt = Date.parse(scan.started_at);
			// A scan without a readable start can't be placed in the window; it is left out.
			if (Number.isNaN(startedAt)) continue;
			scans.push({
				scanId: scan.scan_id,
				startedAt,
				// A status Cloudflare adds later is not taken for finished.
				status: scan.status === "completed" ? "completed" : "in_progress",
			});
		}
		return { state: "ok", quota: result.quota, scans };
	} catch (error) {
		return { state: "failed", failure: failureOf(error, options) };
	}
}

/**
 * When the account may start its next on-demand scan: `now` while some are left, or when the
 * oldest scan counted in the rolling window leaves it. Null when the list does not say, as when
 * the scans that used the quota are not among the ones Cloudflare lists.
 */
export function nextInsightScanAt(read: InsightScans, now: number): number | null {
	if (read.quota.available > 0) return now;
	const inWindow = read.scans
		.map((scan) => scan.startedAt)
		.filter((startedAt) => startedAt > now - QUOTA_WINDOW_MS)
		.sort((a, b) => a - b);
	// The window frees a scan when the oldest of those that fill it is 24 hours old. With fewer
	// listed than used, the ones that fill it are not all known.
	if (inWindow.length < read.quota.used) return null;
	const oldest = inWindow[inWindow.length - read.quota.used];
	return oldest === undefined ? null : oldest + QUOTA_WINDOW_MS;
}

export interface WaitOptions {
	/** How long to wait for the scan to finish before saying it is still running. */
	readonly timeoutMs: number;
	/** How long between two looks at it. */
	readonly intervalMs: number;
	/** Stand-ins for the clock and for waiting, in tests. */
	readonly now?: () => number;
	readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * What waiting for a scan came to, with the last list read, when one was. `running` only when that
 * read lists this scan as in progress; `unseen` when the time ran out and it did not list this scan
 * at all, which is no proof that it runs: Cloudflare's list may lag, or may not hold it.
 */
export type InsightScanWait =
	| { readonly state: "completed"; readonly last: InsightScans }
	| { readonly state: "running"; readonly last: InsightScans }
	| { readonly state: "unseen"; readonly last: InsightScans }
	| {
			readonly state: "failed";
			readonly failure: UpstreamFailure;
			readonly last: InsightScans | null;
	  };

/** Settles when `ms` have passed, or rejects with the abort when `signal` aborts first. */
function realSleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const stop = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", stop);
			resolve();
		}, ms);
		signal?.addEventListener("abort", stop, { once: true });
	});
}

/**
 * Looks at the account's scans until this one has finished, or until `timeoutMs` has passed. It
 * only reads. A failed look ends the wait instead of being tried again, since what failed (a
 * refusal, a rate limit) would fail the same way a few seconds later.
 *
 * `timeoutMs` is checked between looks, so it does not bound a look that stalls: a caller that
 * needs a hard end passes `options.signal`, which ends a look, its body and the pause between two
 * looks, and throws the abort.
 */
export async function waitForInsightScan(
	account: Account,
	scanId: string,
	wait: WaitOptions,
	options: FetchOptions = {},
): Promise<InsightScanWait> {
	const now = wait.now ?? Date.now;
	const sleep = wait.sleep ?? ((ms: number) => realSleep(ms, options.signal));
	const deadline = now() + wait.timeoutMs;
	let last: InsightScans | null = null;
	for (;;) {
		const read = await listInsightScans(account, options);
		if (read.state === "failed") return { state: "failed", failure: read.failure, last };
		last = { quota: read.quota, scans: read.scans };
		const scan = read.scans.find((one) => one.scanId === scanId);
		if (scan?.status === "completed") return { state: "completed", last };
		// A look that would fall on the deadline is not waited for: a caller that ends the wait
		// with a signal at that moment would cut it off.
		if (now() + wait.intervalMs >= deadline) {
			return { state: scan ? "running" : "unseen", last };
		}
		await sleep(wait.intervalMs);
	}
}
