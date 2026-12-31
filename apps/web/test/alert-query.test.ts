import { afterAll, beforeAll, expect, it } from "vitest";
import { startGuard } from "./guard-worker";

let guard: Awaited<ReturnType<typeof startGuard>>;

beforeAll(async () => {
	guard = await startGuard("https://guard.test");
});

afterAll(async () => {
	await guard?.dispose();
});

// The hourly alert's first question (`sendAlerts` in notifications/send.ts). Without an index by
// the time a finding was raised it reads every open finding of every workspace.
it("finds the findings raised lately by their time", async () => {
	const { results } = await guard.db
		.prepare(
			`EXPLAIN QUERY PLAN SELECT DISTINCT organization_id FROM finding
			WHERE source <> 'credential-incident' AND resolved_at IS NULL AND dismissed_at IS NULL
				AND severity IN ('critical', 'high') AND (notified_at IS NULL OR notified_at < raised_at)
				AND raised_at > ?1
			ORDER BY organization_id LIMIT 50`,
		)
		.bind(0)
		.all<{ detail: string }>();
	expect(results.map((row) => row.detail).join("; ")).toContain(
		"SEARCH finding USING INDEX finding_raised_idx (raised_at>?)",
	);
});
