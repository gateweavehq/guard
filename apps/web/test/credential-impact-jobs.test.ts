import { afterEach, expect, it } from "vitest";
import type { ConnectionView } from "../src/lib/connection-schemas";
import { githubToken, HOURLY, origin, startWorld, type World } from "./connections-world";

// AGT-420: the credential-impact feed is our own opted-in source, so a read that fails fails its job,
// and a feed due a little after the hourly run is read in that run.

const workspaceId = "credential-impact-jobs-workspace";
const slug = "credential-impact-jobs";
const settings = {
	CREDENTIAL_IMPACT_SOURCE: JSON.stringify({
		workspaceId,
		repositoryId: 72,
		repository: "acme/ops",
		componentLabels: { "site-deploy": "Site deployment" },
	}),
};

let world: World;
afterEach(async () => world?.dispose());

async function optedIn() {
	world = await startWorld({ settings });
	await world.guard.db.batch([
		world.guard.db
			.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?1, ?2, ?3, ?4)")
			.bind(workspaceId, "Credential pilot", slug, Date.now()),
		world.guard.db
			.prepare(
				"INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)",
			)
			.bind(crypto.randomUUID(), workspaceId, world.owner.userId, Date.now()),
	]);
	world.upstream.addRepository("acme/ops", githubToken(1), 72);
	const made = await world.act<{ connection: ConnectionView }>(
		world.owner,
		{ action: "connect-github", repository: "acme/ops", token: githubToken(1) },
		slug,
	);
	expect(made.status).toBe(200);
	const id = made.body.connection.id;
	expect(
		(await world.act(world.owner, { action: "credential-impact", id, enabled: true }, slug)).status,
	).toBe(200);
	const repo = world.upstream.repositories.get("acme/ops");
	if (!repo) throw new Error("Missing fixture repository");
	return repo;
}

/** An hourly run on a weekday that is not a Monday, so that no weekly summary joins in. */
const hourly = (offset = 0) => {
	const at = new Date(Date.now() + offset);
	if (at.getUTCDay() === 1) at.setUTCDate(at.getUTCDate() + 1);
	return world.guard.runScheduled(0, HOURLY, at);
};
const state = async (name: string) => {
	const body = (await (await world.guard.fetch(`${origin}/health/jobs`)).json()) as {
		jobs: { name: string; state: string }[];
	};
	return body.jobs.find((job) => job.name === name)?.state;
};
const feedReads = () =>
	world.upstream.seen.filter(({ path }) => path.startsWith("/repositories/72/")).length;
const dueIn = (ms: number) =>
	world.guard.db
		.prepare(
			"UPDATE credential_impact_feed SET next_scan_at = ?1, scan_started_at = NULL WHERE organization_id = ?2",
		)
		.bind(Date.now() + ms, workspaceId)
		.run();

it("fails credential-impacts when the feed cannot be read, until it is read again", async () => {
	const repo = await optedIn();
	await dueIn(-60_000);
	repo.status = 500;
	await hourly();
	expect(await state("credential-impacts")).toBe("failed");
	// Nothing due the next hour: still failed.
	await hourly();
	expect(await state("credential-impacts")).toBe("failed");
	repo.status = undefined;
	repo.credentialImpact = JSON.stringify({
		version: 1,
		incidents: [
			{
				issue: "SEC-58",
				revision: 1,
				severity: "critical",
				state: "resolved",
				observedAt: new Date().toISOString(),
				nextAction: "close",
				impact: [{ component: "site-deploy", dependency: "unknown", health: "reachable" }],
			},
		],
	});
	await dueIn(-60_000);
	await hourly();
	expect(await state("credential-impacts")).toBe("ok");
});

it("reads a feed due a few minutes after the hourly run in that run", async () => {
	await optedIn();
	await dueIn(5 * 60_000);
	const before = feedReads();
	await hourly();
	expect(feedReads()).toBeGreaterThan(before);
});

it("fails the notifications when the credential impacts cannot be read for the alerts", async () => {
	await optedIn();
	await world.guard.db
		.prepare("ALTER TABLE credential_impact_revision RENAME TO revision_gone")
		.run();
	await hourly();
	expect(await state("notifications")).toBe("failed");
});

it("shows an active incident again after its connection was removed and added", async () => {
	const repo = await optedIn();
	repo.credentialImpact = JSON.stringify({
		version: 1,
		incidents: [
			{
				issue: "SEC-58",
				revision: 1,
				severity: "critical",
				state: "active-exposure",
				observedAt: new Date().toISOString(),
				nextAction: "revoke-old-credential",
				impact: [{ component: "site-deploy", dependency: "unknown", health: "reachable" }],
			},
		],
	});
	const found = () =>
		world.guard.db
			.prepare("SELECT connection_id, severity, resolved_at FROM finding WHERE fingerprint = ?1")
			.bind("credential-incident:SEC-58")
			.all();
	await dueIn(-60_000);
	await hourly();
	const first = (await found()).results[0] as { connection_id: string };
	expect(first).toBeDefined();

	expect(
		(await world.act(world.owner, { action: "remove", id: first.connection_id }, slug)).status,
	).toBe(200);
	expect((await found()).results).toEqual([]);
	const made = await world.act<{ connection: ConnectionView }>(
		world.owner,
		{ action: "connect-github", repository: "acme/ops", token: githubToken(1) },
		slug,
	);
	const { id } = made.body.connection;
	await world.act(world.owner, { action: "credential-impact", id, enabled: true }, slug);
	await dueIn(-60_000);
	await hourly();
	expect((await found()).results).toEqual([
		{ connection_id: id, severity: "critical", resolved_at: null },
	]);
});
