import { describe, expect, it } from "vitest";
import { createWorkspace } from "./accounts";
import { origin, World } from "./connections-world";
import {
	address,
	attempt,
	expire,
	finish,
	id,
	refused,
	savedKey,
	setObserve,
	stalledSave,
	start,
	trackConnectHooks,
	world,
} from "./track-connect-kit";
import { OTHER_ACCOUNT_ID } from "./upstreams";

trackConnectHooks();

describe("connecting a Track source by approval", () => {
	it("saves before the sweep claims the attempt", async () => {
		const track = world.upstream.track;
		// The first undo holds the sweep after it has read both expired attempts.
		track.behaviour.exchangeFault = "name";
		track.behaviour.undoStatus = 500;
		expect(await finish(await start())).toContain(refused);
		track.behaviour.exchangeFault = "";
		track.behaviour.undoStatus = 200;
		const save = await stalledSave();
		await world.guard.db
			.prepare(
				"UPDATE track_connect SET expires_at=-1, last_tried_at=NULL, undo_until=undo_until-60000 WHERE organization_id=? AND connection_id=? AND status='undoing'",
			)
			.bind(world.workspaceId, id)
			.run();
		const hold = Promise.withResolvers<void>();
		track.behaviour.holdUndo = hold.promise;
		const sweep = world.guard.runScheduled();
		try {
			await expect.poll(() => track.undos.length).toBe(2);
			expect(track.undos[1]).toBe(track.undos[0]);
			save.resume();
			expect(await save.result).toContain("Operations");
		} finally {
			save.resume();
			hold.resolve();
			await sweep;
		}
		expect([...track.sources.keys()]).toEqual([await savedKey()]);
		expect(track.undos).toHaveLength(2);
		expect(await attempt()).toMatchObject({
			status: "saved",
			verifier_sealed: null,
			undo_sealed: null,
		});
		expect(await attempt(true)).toBeNull();
	});

	it("refuses a stalled save once the sweep claims its undo", async () => {
		const save = await stalledSave();
		const track = world.upstream.track;
		const hold = Promise.withResolvers<void>();
		track.behaviour.holdUndo = hold.promise;
		const sweep = world.guard.runScheduled();
		try {
			await expect.poll(() => track.undos.length).toBe(1);
			expect(await attempt()).toMatchObject({ status: "undoing" });
			save.resume();
			expect(await save.result).toContain(refused);
			expect(await world.trackRow()).toBeNull();
		} finally {
			save.resume();
			hold.resolve();
			await sweep;
		}
		expect(track.undos).toHaveLength(1);
		expect(track.sources.size).toBe(0);
		expect(await attempt()).toBeNull();
	});

	it.each([429, 500])(
		"retries an interrupted exchange across daily runs after HTTP %i",
		async (status) => {
			const save = await stalledSave();
			const track = world.upstream.track;
			track.behaviour.undoStatus = status;
			try {
				await world.guard.runScheduled();
				expect(await attempt()).toMatchObject({
					status: "undoing",
					undo_attempts: 1,
					undo_status: status,
				});
				track.behaviour.undoStatus = 200;
				await world.guard.runScheduled();
			} finally {
				save.resume();
			}
			expect(await save.result).toContain(refused);
			expect(track.undos).toHaveLength(2);
			expect(track.sources.size).toBe(0);
			expect(await attempt()).toBeNull();
		},
	);

	it("drops a past undo deadline without calling Track", async () => {
		const track = world.upstream.track;
		track.behaviour.undoUntil = new Date(Date.now() - 1000).toISOString();
		const save = await stalledSave();
		try {
			await world.guard.runScheduled();
		} finally {
			save.resume();
		}
		expect(await save.result).toContain(refused);
		expect(track.undos).toHaveLength(0);
		expect(track.sources.size).toBe(1);
		expect(await attempt()).toBeNull();
	});

	it("keeps a source that received an event before undo", async () => {
		const save = await stalledSave();
		const track = world.upstream.track;
		try {
			const event = await track.handler(
				new Request(`${address}/api/events`, {
					method: "POST",
					headers: { authorization: `Bearer ${track.sourceKeys[0]}` },
					body: JSON.stringify({ key: "signal", state: "open" }),
				}),
			);
			expect(event.status).toBe(200);
			await world.guard.runScheduled();
		} finally {
			save.resume();
		}
		expect(await save.result).toContain(refused);
		expect(track.sources.size).toBe(1);
		expect(await attempt()).toBeNull();
	});

	it("retains an oversized invalid_undo answer for another daily run", async () => {
		const track = world.upstream.track;
		track.behaviour.exchangeFault = "missing deadline";
		track.behaviour.undoStatus = 400;
		track.behaviour.oversizedUndo = true;
		expect(await finish(await start())).toContain(refused);
		expect(await attempt()).toMatchObject({
			status: "undoing",
			undo_until: null,
			undo_attempts: 1,
			undo_status: 400,
		});
		expect(track.sources.size).toBe(1);
		track.behaviour.undoStatus = 200;
		await world.guard.runScheduled();
		expect(track.sources.size).toBe(0);
		expect(await attempt()).toBeNull();
	});

	it("recovers a late token when the sweep already removed the empty exchange", async () => {
		const track = world.upstream.track;
		const hold = Promise.withResolvers<void>();
		track.behaviour.holdExchange = hold.promise;
		track.behaviour.undoStatus = 500;
		const result = finish(await start());
		try {
			await expect.poll(() => track.exchanges.length).toBe(1);
			await expire();
			await world.guard.runScheduled();
			expect(await attempt()).toBeNull();
		} finally {
			hold.resolve();
		}
		expect(await result).toContain(refused);
		expect(await attempt()).toMatchObject({ status: "undoing", undo_attempts: 1 });
		expect(await world.trackRow()).toBeNull();
		track.behaviour.undoStatus = 200;
		await world.guard.runScheduled();
		expect(track.sources.size).toBe(0);
		expect(await attempt()).toBeNull();
	});

	it("leaves the exchange for the sweep when both the save and its recovery read fail", async () => {
		const a = await start();
		let hidden = false;
		setObserve(async (phase) => {
			if (phase === "before") {
				await world.guard.db.exec("ALTER TABLE track_connect RENAME TO hidden_attempt");
				hidden = true;
			}
		});
		try {
			expect(await finish(a)).toContain(refused);
			expect(hidden).toBe(true);
			expect(world.upstream.track.undos).toHaveLength(0);
		} finally {
			setObserve(undefined);
			if (hidden) await world.guard.db.exec("ALTER TABLE hidden_attempt RENAME TO track_connect");
		}
		expect(await attempt()).toMatchObject({ status: "exchanging" });
		await expire();
		await world.guard.runScheduled();
		expect(world.upstream.track.sources.size).toBe(0);
		expect(await attempt()).toBeNull();
	});

	it("refuses a starter demoted during exchange", async () => {
		const admin = await world.addMember("admin", "admin");
		const hold = Promise.withResolvers<void>();
		const track = world.upstream.track;
		track.behaviour.holdExchange = hold.promise;
		const result = finish(await start(admin), admin);
		try {
			await expect.poll(() => track.exchanges.length).toBe(1);
			await world.guard.db
				.prepare("UPDATE member SET role='member' WHERE organization_id=? AND user_id=?")
				.bind(world.workspaceId, admin.userId)
				.run();
		} finally {
			hold.resolve();
		}
		expect(await result).toContain(refused);
		expect(await world.trackRow()).toBeNull();
		expect(track.sources.size).toBe(0);
	});

	it("keeps the newest setup when an older exchange answers last", async () => {
		const track = world.upstream.track;
		const hold = Promise.withResolvers<void>();
		track.behaviour.holdExchange = hold.promise;
		const first = finish(await start());
		try {
			await expect.poll(() => track.exchanges.length).toBe(1);
			track.behaviour.holdExchange = null;
			expect(await finish(await start())).toContain("Operations");
		} finally {
			hold.resolve();
		}
		expect(await first).toContain(refused);
		expect(await savedKey()).toBe(track.sourceKeys[0]);
		expect([...track.sources.keys()]).toEqual([track.sourceKeys[0]]);
	});

	it("keeps a pending approval after a paste that changed nothing", async () => {
		const paste = {
			action: "source",
			connectionId: id,
			address,
			key: `gws_${"P".repeat(43)}`,
		} as const;
		expect((await world.changeTrack(world.owner, paste)).status).toBe(200);
		const approval = await start();
		expect((await world.changeTrack(world.owner, paste)).status).toBe(409);
		expect(await finish(approval)).toContain("Operations");
	});

	it("recovers a saved same-digest completion when the acknowledgement is lost", async () => {
		const save = await stalledSave(false);
		try {
			const key = world.upstream.track.sourceKeys[0];
			if (!key) throw Error("Missing source");
			expect(
				(await world.changeTrack(world.owner, { action: "source", connectionId: id, address, key }))
					.status,
			).toBe(200);
			setObserve(async (phase) => {
				if (phase === "after") throw Error();
			});
		} finally {
			save.resume();
		}
		expect(await save.result).toContain("Operations");
		expect(world.upstream.track.undos).toHaveLength(0);
	});

	it("recovers the approval's own save after a later paste and prunes its receipt after a day", async () => {
		const key = `gws_${"P".repeat(43)}`;
		let pasted = 0;
		setObserve(async (phase) => {
			if (phase === "after") {
				pasted = (
					await world.changeTrack(world.owner, { action: "source", connectionId: id, address, key })
				).status;
				throw Error();
			}
		});
		const before = Date.now();
		expect(await finish(await start())).toContain("Operations");
		expect(pasted).toBe(200);
		expect(await savedKey()).toBe(key);
		expect(world.upstream.track.undos).toHaveLength(0);
		const receipt = () =>
			world.guard.db
				.prepare(
					"SELECT status, expires_at, verifier_sealed, undo_sealed FROM track_connect WHERE organization_id=? AND connection_id=?",
				)
				.bind(world.workspaceId, id)
				.first<{ expires_at: number }>();
		await world.guard.runScheduled();
		const saved = await receipt();
		expect(saved).toMatchObject({ status: "saved", verifier_sealed: null, undo_sealed: null });
		expect(saved?.expires_at).toBeGreaterThanOrEqual(before + 86_400_000);
		expect(saved?.expires_at).toBeLessThanOrEqual(Date.now() + 86_400_000);
		await expire();
		await world.guard.runScheduled();
		expect(await receipt()).toBeNull();
	});

	it("undoes the issuing source when the digest is installed at a different Track origin", async () => {
		const save = await stalledSave(false);
		try {
			const key = world.upstream.track.sourceKeys[0];
			if (!key) throw Error("Missing key");
			expect(
				(
					await world.changeTrack(world.owner, {
						action: "source",
						connectionId: id,
						address: "https://other.test",
						key,
					})
				).status,
			).toBe(200);
		} finally {
			save.resume();
		}
		expect(await save.result).toContain(refused);
		expect(world.upstream.track.undos).toHaveLength(1);
		expect(world.guard.outbound).toContain(`${address}/api/connect/undo`);
		expect(world.upstream.track.sources.size).toBe(0);
		expect(await savedKey()).toBe(world.upstream.track.sourceKeys[0]);
		expect(await attempt()).toBeNull();
	});

	it("drops cleanup when the issued key is installed in another workspace", async () => {
		const slug = "second-space";
		const other = new World(
			world.guard,
			world.upstream,
			world.key,
			world.owner,
			slug,
			await createWorkspace(world.guard, origin, world.owner.headers, slug),
		);
		const token = "cf-other-token-abcdefghijklmn1234";
		world.upstream.addAccount(OTHER_ACCOUNT_ID, token, []);
		const connectionId = (await other.connectCloudflare(OTHER_ACCOUNT_ID, token)).connection.id;
		const save = await stalledSave();
		try {
			const key = world.upstream.track.sourceKeys[0];
			if (!key) throw Error("Missing source");
			expect(
				(await other.changeTrack(other.owner, { action: "source", connectionId, address, key }))
					.status,
			).toBe(200);
			await world.guard.runScheduled();
		} finally {
			save.resume();
		}
		expect(await save.result).toContain(refused);
		expect(world.upstream.track.undos).toHaveLength(0);
		expect([...world.upstream.track.sources.keys()]).toEqual(world.upstream.track.sourceKeys);
		expect(await attempt()).toBeNull();
	});
});
