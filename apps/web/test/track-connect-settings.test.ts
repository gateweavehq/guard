import { describe, expect, it } from "vitest";
import {
	address,
	attempt,
	finish,
	id,
	refused,
	savedKey,
	setDemote,
	setObserve,
	stalledSave,
	start,
	trackConnectHooks,
	world,
} from "./track-connect-kit";
import { OTHER_ACCOUNT_ID } from "./upstreams";

trackConnectHooks();

describe("connecting a Track source by approval", () => {
	it.each(["paste", "stop", "remove connection"] as const)(
		"a later %s supersedes the live approval",
		async (action) => {
			expect(await finish(await start())).toContain("Operations");
			const save = await stalledSave(false);
			const key = `gws_${"P".repeat(43)}`;
			let superseded: Awaited<ReturnType<typeof attempt>>;
			try {
				const changed =
					action === "remove connection"
						? await world.act(world.owner, { action: "remove", id })
						: await world.changeTrack(
								world.owner,
								action === "paste"
									? { action: "source", address, connectionId: id, key }
									: { action: "remove" },
							);
				expect(changed.status).toBe(200);
				superseded = await attempt(true);
			} finally {
				save.resume();
			}
			expect(await save.result).toContain(refused);
			expect(superseded).toMatchObject({ superseded: 1 });
			expect(world.upstream.track.undos).toHaveLength(1);
			expect([...world.upstream.track.sources.keys()]).toEqual(
				world.upstream.track.sourceKeys.slice(0, 1),
			);
			if (action === "paste") expect(await savedKey()).toBe(key);
			if (action === "stop") expect(await world.trackRow()).toBeNull();
		},
	);

	it("invalidates pending approvals within each settings action's scope", async () => {
		const token = "cf-other-token-abcdefghijklmn1234";
		world.upstream.addAccount(OTHER_ACCOUNT_ID, token, []);
		const other = (await world.connectCloudflare(OTHER_ACCOUNT_ID, token, "Development")).connection
			.id;
		const pending = async () =>
			(
				await world.guard.db
					.prepare(
						"SELECT connection_id FROM track_connect WHERE organization_id=? AND status='pending'",
					)
					.bind(world.workspaceId)
					.all<{ connection_id: string }>()
			).results;
		await start();
		await start(world.owner, other);
		expect(
			(
				await world.changeTrack(world.owner, {
					action: "source",
					address,
					connectionId: id,
					key: `gws_${"P".repeat(43)}`,
				})
			).status,
		).toBe(200);
		expect(await pending()).toEqual([{ connection_id: other }]);
		await start();
		expect((await world.act(world.owner, { action: "remove", id })).status).toBe(200);
		expect(await pending()).toEqual([{ connection_id: other }]);
		expect((await world.changeTrack(world.owner, { action: "remove" })).status).toBe(200);
		expect(await pending()).toEqual([]);
	});

	it("keeps the installed source when a paste has the same key digest", async () => {
		const save = await stalledSave(false);
		const [key] = world.upstream.track.sourceKeys;
		try {
			if (!key) throw Error("Missing source");
			expect(
				(await world.changeTrack(world.owner, { action: "source", address, connectionId: id, key }))
					.status,
			).toBe(200);
		} finally {
			save.resume();
		}
		expect(await save.result).toContain("Operations");
		expect(world.upstream.track.undos).toHaveLength(0);
		expect([...world.upstream.track.sources.keys()]).toEqual([await savedKey()]);
		expect(await attempt()).toMatchObject({
			status: "saved",
			verifier_sealed: null,
			undo_sealed: null,
		});
		expect(await attempt(true)).toBeNull();
	});

	it("refuses a lost acknowledgement after the sweep completed cleanup", async () => {
		const save = await stalledSave();
		let lost = false;
		try {
			await world.guard.runScheduled();
			expect(await attempt()).toBeNull();
			setObserve(async (phase) => {
				if (phase === "after") {
					lost = true;
					throw Error();
				}
			});
		} finally {
			save.resume();
		}
		expect(await save.result).toContain(refused);
		expect(lost).toBe(true);
		expect(await world.trackRow()).toBeNull();
		expect(world.upstream.track.sources.size).toBe(0);
	});

	it("accepts a deadline with an explicit UTC offset", async () => {
		world.upstream.track.behaviour.undoUntil = new Date(Date.now() + 86400000)
			.toISOString()
			.replace("Z", "+00:00");
		expect(await finish(await start())).toContain("Operations");
		expect(world.upstream.track.undos).toHaveLength(0);
	});

	it("finishes undo after one oversized HTTP 200", async () => {
		const track = world.upstream.track;
		track.behaviour.exchangeFault = "missing deadline";
		track.behaviour.oversizedUndo = true;
		expect(await finish(await start())).toContain(refused);
		expect(await attempt()).toBeNull();
		await world.guard.runScheduled();
		expect(track.undos).toHaveLength(1);
		expect(track.sources.size).toBe(0);
	});

	it("checks the starter's role again when claiming the exchange", async () => {
		const admin = await world.addMember("admin", "admin");
		const a = await start(admin);
		let changed = false;
		setDemote(async () => {
			await world.guard.db
				.prepare("UPDATE member SET role='member' WHERE organization_id=? AND user_id=?")
				.bind(world.workspaceId, admin.userId)
				.run();
			changed = true;
		});
		expect(await finish(a, admin)).toContain(refused);
		expect(changed).toBe(true);
		expect(world.upstream.track.exchanges).toHaveLength(0);
		expect(await attempt()).toMatchObject({ status: "pending" });
	});
});
