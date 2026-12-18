import {
	type FetchOptions,
	INSIGHT_SCANS_PER_DAY,
	type InsightScans,
	listInsightScans,
	nextInsightScanAt,
	startInsightScan,
	type WaitOptions,
	waitForInsightScan,
} from "@gateweave/guard-scan";
import type { CloudflareScanQuotaView, CloudflareScanView } from "../../lib/connection-schemas";

/**
 * How long "Scan now" gives Cloudflare's own scan, all of it: the list read first, the start, and
 * the wait, each response's body included. It runs inside the request, which an admin or an
 * assistant is waiting on, and while the connection is claimed, so it is bounded as a whole; a scan
 * still running after it is waited on again by the next "Scan now" instead of another being started.
 */
export const CLOUDFLARE_SCAN_WAIT: WaitOptions = { timeoutMs: 60_000, intervalMs: 5_000 };
/** A scan Cloudflare lists as running for longer than this is taken to be stuck, not awaited. */
const RUNNING_SCAN_MS = 30 * 60 * 1000;

function quotaView(read: InsightScans | null, now: number): CloudflareScanQuotaView | null {
	if (read === null) return null;
	const next = nextInsightScanAt(read, now);
	return {
		limit: INSIGHT_SCANS_PER_DAY,
		used: read.quota.used,
		available: read.quota.available,
		nextAt: next === null ? null : new Date(next).toISOString(),
	};
}

/**
 * Asks Cloudflare to scan the account, and waits a while for it, before "Scan now" reads the
 * insights. A scan already running (one Guard started a few minutes ago, or one started in the
 * dashboard) is waited on rather than spending another of the account's 5. Nothing is started
 * when the list says none are left, or when the list itself was rate limited, and a refusal is
 * never followed by another try: each is said to the person instead.
 *
 * The quota it returns is only one read after anything was spent, and one that agrees with the
 * answer; otherwise it is null, said as unknown, rather than a count from before the start. A
 * start Guard cannot see the end of, because a look failed or the time ran out, is `unconfirmed`,
 * never `running`.
 *
 * It never throws but for an abort of `options.signal`, since Guard's own read goes on whatever
 * came of it.
 */
export async function cloudflareScanFirst(
	account: { accountId: string; token: string },
	options: FetchOptions,
	wait: WaitOptions,
): Promise<CloudflareScanView> {
	const clock = wait.now ?? Date.now;
	const deadlineAt = clock() + wait.timeoutMs;
	// A timer of our own rather than AbortSignal.timeout, so the deadline runs on the same clock
	// as everything else here, which tests can then move on by hand.
	const deadline = new AbortController();
	const timer = setTimeout(
		() => deadline.abort(new DOMException("Cloudflare's scan took too long", "TimeoutError")),
		wait.timeoutMs,
	);
	const signal = options.signal
		? AbortSignal.any([options.signal, deadline.signal])
		: deadline.signal;
	const bounded: FetchOptions = { ...options, signal };
	// Whether a start may have been asked for: past this, an unknown end is `unconfirmed`.
	let asked = false;
	try {
		const before = await listInsightScans(account, bounded);
		if (before.state === "failed" && before.failure === "rate_limited") {
			// The quota could not be read, and a start would only spend a slot blind.
			return { state: "failed", quota: null };
		}
		const known = before.state === "ok" ? before : null;
		const now = clock();
		const running = known?.scans.find(
			(scan) => scan.status === "in_progress" && scan.startedAt > now - RUNNING_SCAN_MS,
		);
		let scanId = running?.scanId ?? null;
		if (scanId === null) {
			if (known && known.quota.available === 0) {
				return { state: "quota_spent", quota: quotaView(known, now) };
			}
			asked = true;
			const started = await startInsightScan(account, bounded);
			if (started.state === "forbidden") {
				// Refused before anything was spent: the read before still holds.
				return { state: "needs_permission", quota: quotaView(known, clock()) };
			}
			if (started.state === "quota_spent") {
				// One more read says when the next may start. Only one that agrees is shown: a list
				// that still has scans left after a 429 is a moment behind, not a slot to offer.
				const after = await listInsightScans(account, bounded);
				const agrees = after.state === "ok" && after.quota.available === 0 ? after : null;
				return { state: "quota_spent", quota: quotaView(agrees, clock()) };
			}
			// A start that failed may still have been counted; the read before can't say.
			if (started.state === "failed") return { state: "failed", quota: null };
			scanId = started.scanId;
		}
		// Whether this call spent a scan: then only a read that lists it vouches for the count.
		const spent = asked;
		asked = true;
		const waited = await waitForInsightScan(
			account,
			scanId,
			{
				timeoutMs: Math.max(0, deadlineAt - clock()),
				intervalMs: wait.intervalMs,
				now: clock,
				...(wait.sleep && { sleep: wait.sleep }),
			},
			bounded,
		);
		if (waited.state === "completed") {
			return { state: "completed", quota: quotaView(waited.last, clock()) };
		}
		// Running only when the last read lists this very scan in progress: a list that answers
		// without it, or a look that failed, is no proof. Unseen after a start of ours, the count
		// may not include it yet, so none is shown.
		const seen = waited.last?.scans.some(
			(scan) => scan.scanId === scanId && scan.status === "in_progress",
		);
		if (seen) return { state: "running", quota: quotaView(waited.last, clock()) };
		return { state: "unconfirmed", quota: spent ? null : quotaView(waited.last, clock()) };
	} catch (error) {
		if (options.signal?.aborted) throw error;
		// The time ran out (or something of ours failed): what is known is said, nothing more.
		return { state: asked ? "unconfirmed" : "failed", quota: null };
	} finally {
		clearTimeout(timer);
	}
}
