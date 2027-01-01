import type { Database } from "./db";

/** Scan outcomes that are our side's failure, not a customer's (connections/scan.ts). */
export const OUR_SCAN_FAILURES = ["unreadable", "unrecorded"] as const;

// The heartbeat of the scheduled jobs and the public answer about them, GET /health/jobs: names
// and ages only, no counts, no error text, no addresses.

const HOUR = 60;
const DAY = 24 * HOUR;

/** Each job and how often it runs, in minutes (the two Cron Triggers). */
export const JOBS = {
	scans: HOUR,
	"credential-impacts": HOUR,
	reports: HOUR,
	notifications: HOUR,
	webhooks: HOUR,
	prune: DAY,
	secrets: DAY,
	"track-cleanup": DAY,
} as const;

export type JobName = keyof typeof JOBS;

/** "late" after twice the job's own interval and this much. */
const GRACE_MINUTES = 15;

/** What a job answers when nothing was due: it ran, and says nothing new of how the work goes. */
export const IDLE = "idle";

/**
 * Runs one job and leaves its heartbeat. The work answers false when our side could not do a part
 * of it, and IDLE when nothing was due: then the job keeps what it was, so a failure stays until the
 * same work went well (AGT-420). Nothing is thrown from here, so one job never stops the next.
 */
export async function runJob(
	db: Database,
	name: JobName,
	// biome-ignore lint/suspicious/noConfusingVoidType: most jobs have nothing to answer.
	work: () => Promise<boolean | typeof IDLE | void>,
): Promise<void> {
	let ok = false;
	let idle = false;
	try {
		const answer = await work();
		idle = answer === IDLE;
		ok = answer !== false;
	} catch {
		// Only the job's name: an error can carry a workspace's own words.
		console.error(`${name}: failed`);
	}
	try {
		await db.$client
			.prepare(
				`INSERT INTO job_run (name, finished_at, ok) VALUES (?1, ?2, ?3)
				ON CONFLICT (name) DO UPDATE SET finished_at = ?2,
					ok = CASE WHEN ?4 = 1 THEN job_run.ok ELSE ?3 END`,
			)
			.bind(name, Date.now(), ok ? 1 : 0, idle ? 1 : 0)
			.run();
	} catch {
		// A heartbeat that cannot be written shows as a late job.
		console.error(`${name}: heartbeat failed`);
	}
}

function answer(ok: boolean, jobs: object[]): Response {
	return Response.json(
		{ ok, jobs },
		{ status: ok ? 200 : 503, headers: { "cache-control": "public, max-age=60" } },
	);
}

export async function jobsHealth(db: Database | undefined, now = Date.now()): Promise<Response> {
	if (!db) return answer(false, []);
	try {
		const { results } = await db.$client
			.prepare("SELECT name, finished_at, ok FROM job_run")
			.all<{ name: string; finished_at: number; ok: number }>();
		// A connection that has been due for longer than a late job would be: the scan job runs,
		// and still does not keep up.
		const overdue = await db.$client
			.prepare("SELECT 1 AS n FROM connection WHERE next_scan_at < ?1 LIMIT 1")
			.bind(now - (2 * JOBS.scans + GRACE_MINUTES) * 60_000)
			.first();
		// A connection whose last scan failed on our side (its token would not open, or the scan
		// could not be written) keeps scans failed until it scans again (AGT-420). One a customer's
		// own token or Cloudflare refused does not.
		const ours = await db.$client
			.prepare("SELECT 1 AS n FROM connection WHERE last_scan_outcome IN (?1, ?2) LIMIT 1")
			.bind(OUR_SCAN_FAILURES[0], OUR_SCAN_FAILURES[1])
			.first();
		const known = new Map(results.map((row) => [row.name, row]));
		const jobs = Object.entries(JOBS).map(([name, interval]) => {
			const row = known.get(name);
			const ageMinutes = row ? Math.max(0, Math.floor((now - row.finished_at) / 60_000)) : 0;
			const late =
				!row || ageMinutes > 2 * interval + GRACE_MINUTES || (name === "scans" && !!overdue);
			const failed = row?.ok === 0 || (name === "scans" && !!ours);
			return { name, ageMinutes, state: failed ? "failed" : late ? "late" : "ok" };
		});
		return answer(
			jobs.every((job) => job.state === "ok"),
			jobs,
		);
	} catch {
		console.error("health: the jobs could not be read");
		return answer(false, []);
	}
}
