import { describe, expect, it } from "vitest";
import { isSealer, sealerFor } from "../src/server/secrets";
import {
	addJobs,
	address,
	attempt,
	finish,
	id,
	refused,
	start,
	trackConnectHooks,
	world,
} from "./track-connect-kit";

trackConnectHooks();

describe("connecting a Track source by approval", () => {
	it("keeps an existing undo token when late exchange recovery finds a nonempty row", async () => {
		const approval = await start();
		const row = await attempt();
		const sealer = await sealerFor({ SECRETS_KEY: world.key }, world.workspaceId);
		if (!row || !isSealer(sealer)) throw Error("Missing attempt");
		const earlier = await sealer.seal(`track-undo:${row.state_hash}`, "already-kept");
		const track = world.upstream.track;
		const hold = Promise.withResolvers<void>();
		track.behaviour.holdExchange = hold.promise;
		const result = finish(approval);
		try {
			await expect.poll(() => track.exchanges.length).toBe(1);
			await world.guard.db
				.prepare("UPDATE track_connect SET undo_sealed=? WHERE organization_id=? AND state_hash=?")
				.bind(earlier, world.workspaceId, row.state_hash)
				.run();
		} finally {
			hold.resolve();
		}
		expect(await result).toContain(refused);
		expect(await attempt()).toMatchObject({ undo_sealed: earlier, status: "exchanging" });
		expect(track.undos).toHaveLength(0);
	});

	it("expires 25 pending approvals and sends a failed undo in one run", async () => {
		const track = world.upstream.track;
		track.behaviour.exchangeFault = "missing deadline";
		track.behaviour.undoStatus = 500;
		expect(await finish(await start())).toContain(refused);
		expect(track.sources.size).toBe(1);
		await world.guard.db
			.prepare(`WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i+1 FROM n WHERE i<25)
			INSERT INTO track_connect(organization_id,connection_id,user_id,address,name,state_hash,status,expires_at)
			SELECT ?,?,?,?,'expired','pending-' || i,'pending',0 FROM n`)
			.bind(world.workspaceId, id, world.owner.userId, address)
			.run();
		track.behaviour.undoStatus = 200;
		await world.guard.runScheduled();
		expect(track.undos).toHaveLength(2);
		expect(track.sources.size).toBe(0);
		expect(await attempt()).toBeNull();
	});

	it("tries a known deadline before an unknown deadline at the same retry position", async () => {
		await addJobs(2, Date.now() + 60_000, 1);
		await world.guard.db
			.prepare(
				"UPDATE track_connect SET address=?, undo_until=CASE WHEN state_hash='job-0' THEN NULL ELSE undo_until END WHERE organization_id=?",
			)
			.bind(address, world.workspaceId)
			.run();
		await world.guard.runScheduled();
		expect(world.upstream.track.undos).toEqual(["job-1", "job-0"]);
	});

	it("drops every expired undo outside the daily cap without contacting Track", async () => {
		await addJobs(30, Date.now() - 1, null);
		await world.guard.runScheduled();
		expect(await attempt()).toBeNull();
		expect(world.guard.outbound).not.toContain("https://unreachable.test/api/connect/undo");
	});

	it.each([true, false])(
		"reaches a healthy source behind 25 unreachable jobs (never tried = %s)",
		async (neverTried) => {
			// A malformed exchange keeps a real source and undo at healthy Track, with no deadline.
			const track = world.upstream.track;
			track.behaviour.exchangeFault = "missing deadline";
			track.behaviour.undoStatus = 500;
			expect(await finish(await start())).toContain(refused);
			expect(track.sources.size).toBe(1);
			if (neverTried)
				await world.guard.db
					.prepare(
						"UPDATE track_connect SET last_tried_at=NULL, undo_attempts=0 WHERE organization_id=? AND connection_id=?",
					)
					.bind(world.workspaceId, id)
					.run();
			await addJobs(25, Date.now() + 60_000, 1);
			track.behaviour.undoStatus = 200;
			await world.guard.runScheduled();
			if (!neverTried) {
				expect(track.sources.size).toBe(1);
				await world.guard.runScheduled();
			}
			expect(track.sources.size).toBe(0);
		},
	);
});
