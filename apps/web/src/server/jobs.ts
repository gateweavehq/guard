import type { Database } from "./db";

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

/**
 * Runs one job and leaves its heartbeat. The work answers false when a part of it failed. Nothing
 * is thrown from here, so one job never stops the next.
 */
export async function runJob(
	db: Database,
	name: JobName,
	// biome-ignore lint/suspicious/noConfusingVoidType: most jobs have nothing to answer.
	work: () => Promise<boolean | void>,
): Promise<void> {
	let ok = false;
	try {
		ok = (await work()) !== false;
	} catch {
		// Only the job's name: an error can carry a workspace's own words.
		console.error(`${name}: failed`);
	}
	try {
		await db.$client
			.prepare(
				`INSERT INTO job_run (name, finished_at, ok) VALUES (?1, ?2, ?3)
				ON CONFLICT (name) DO UPDATE SET finished_at = ?2, ok = ?3`,
			)
			.bind(name, Date.now(), ok ? 1 : 0)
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
		const known = new Map(results.map((row) => [row.name, row]));
		const jobs = Object.entries(JOBS).map(([name, interval]) => {
			const row = known.get(name);
			const ageMinutes = row ? Math.max(0, Math.floor((now - row.finished_at) / 60_000)) : 0;
			const late =
				!row || ageMinutes > 2 * interval + GRACE_MINUTES || (name === "scans" && !!overdue);
			return { name, ageMinutes, state: row?.ok === 0 ? "failed" : late ? "late" : "ok" };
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
