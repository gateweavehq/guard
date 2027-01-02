import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isSealer, sealerFor } from "../src/server/secrets";
import { sourceKeyPlace } from "../src/server/track/key";
import { origin } from "./connections-world";
import {
	address,
	attempt,
	finish,
	id,
	post,
	refused,
	start,
	trackConnectHooks,
	world,
} from "./track-connect-kit";

trackConnectHooks();

describe("connecting a Track source by approval", () => {
	it("keeps the verifier sealed, saves the first address only on return, and spends each state once", async () => {
		const a = await start();
		expect([...a.url.searchParams.keys()].sort()).toEqual([
			"challenge",
			"links",
			"name",
			"product",
			"return",
			"state",
		]);
		expect(a.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(Object.fromEntries(a.url.searchParams)).toMatchObject({
			product: "guard",
			name: "Production",
			links: origin,
			return: `${origin}/${world.slug}/settings/track/connected`,
		});
		const row = await attempt();
		expect(row?.state_hash).toBe(createHash("sha256").update(a.state).digest("base64url"));
		expect(row?.verifier_sealed?.startsWith("v2.")).toBe(true);
		expect(JSON.stringify(row).includes(a.state)).toBe(false);
		expect(await world.trackRow()).toBeNull();
		const page = await world.page(
			`/${world.slug}/settings/track/connected?state=${a.state}&code=${a.code}`,
		);
		expect(page.status).toBe(200);
		expect(page.text).toContain("Connecting Track");
		expect(world.upstream.track.exchanges.length).toBe(0);
		// The source insert must see a durable undo token in the claimed row.
		await world.guard.db
			.prepare(`CREATE TRIGGER needs_undo BEFORE INSERT ON track_source
			WHEN NOT EXISTS (SELECT 1 FROM track_connect a JOIN connection c ON c.id=NEW.connection_id
				WHERE a.organization_id=c.organization_id AND a.connection_id=c.id AND a.status='exchanging'
				AND a.undo_sealed LIKE 'v2.%')
			BEGIN SELECT RAISE(ABORT,'missing sealed undo'); END`)
			.run();
		const hold = Promise.withResolvers<void>();
		world.upstream.track.behaviour.holdExchange = hold.promise;
		const first = finish(a);
		try {
			await expect.poll(() => world.upstream.track.exchanges.length).toBe(1);
			expect(await finish(a)).toContain(refused);
		} finally {
			hold.resolve();
		}
		expect(await first).toContain("Operations");
		expect(await finish(a)).toContain(refused);
		const exchanges = world.upstream.track.exchanges;
		expect(exchanges).toHaveLength(1);
		expect(JSON.stringify(row).includes(exchanges[0]?.verifier ?? "")).toBe(false);
		expect(await world.trackRow()).toMatchObject({ address, source_mode: 1 });
		expect(await attempt()).toMatchObject({
			status: "saved",
			verifier_sealed: null,
			undo_sealed: null,
		});
		expect(await attempt(true)).toBeNull();
		expect(
			await world.guard.db
				.prepare(
					"SELECT key_hint FROM track_source s JOIN connection c ON c.id=s.connection_id WHERE c.organization_id=? AND c.id=?",
				)
				.bind(world.workspaceId, id)
				.first(),
		).toEqual({
			key_hint: world.upstream.track.sourceKeys[0]?.slice(-4),
		});
	});

	it("switches a workspace from its existing agent key", async () => {
		const key = `gwt_${"A".repeat(43)}`;
		world.upstream.track.addWorkspace("acme", key);
		expect(
			(
				await world.changeTrack(world.owner, {
					action: "save",
					address,
					workspace: "acme",
					team: "DEMO",
					key,
				})
			).status,
		).toBe(200);
		expect(await finish(await start())).toContain("Operations");
		expect(await world.trackRow()).toMatchObject({ key_sealed: "", key_hint: "", source_mode: 1 });
	});

	it("reconnects with a replacement sealed key and leaves the previous source in Track", async () => {
		const track = world.upstream.track;
		expect(await finish(await start())).toContain("Operations");
		expect(await finish(await start())).toContain("Operations");
		const rows = await world.guard.db
			.prepare(
				"SELECT s.key_sealed FROM track_source s JOIN connection c ON c.id=s.connection_id WHERE c.organization_id=? AND c.id=?",
			)
			.bind(world.workspaceId, id)
			.all<{ key_sealed: string }>();
		expect(rows.results).toHaveLength(1);
		const sealer = await sealerFor({ SECRETS_KEY: world.key }, world.workspaceId);
		if (!isSealer(sealer) || !rows.results[0]) throw Error("Missing source");
		expect(await sealer.open(sourceKeyPlace(id), rows.results[0].key_sealed)).toBe(
			track.sourceKeys[1],
		);
		expect([...track.sources.keys()]).toEqual(track.sourceKeys);
		expect(track.undos).toEqual([]);
	});

	it("replaces a pending state and consumes a denial", async () => {
		const first = await start();
		const second = await start();
		expect(await finish(first)).toContain(refused);
		expect(await post("finishTrackConnect", { state: second.state, error: "denied" })).toContain(
			refused,
		);
		expect(await attempt()).toBeNull();
		expect(await world.trackRow()).toBeNull();
		expect(world.upstream.track.exchanges).toHaveLength(0);
	});

	it("refuses another admin's state and a demoted starter", async () => {
		const admin = await world.addMember("admin", "admin");
		const a = await start(admin);
		expect(await finish(a)).toContain(refused);
		await world.guard.db
			.prepare("UPDATE member SET role='member' WHERE organization_id=? AND user_id=?")
			.bind(world.workspaceId, admin.userId)
			.run();
		expect(await finish(a, admin)).toContain(refused);
		expect(world.upstream.track.exchanges).toHaveLength(0);
	});

	it("refuses an expired state and sweeps it", async () => {
		const a = await start();
		await world.guard.db
			.prepare("UPDATE track_connect SET expires_at=0 WHERE organization_id=? AND connection_id=?")
			.bind(world.workspaceId, id)
			.run();
		expect(await finish(a)).toContain(refused);
		expect(world.upstream.track.exchanges).toHaveLength(0);
		await world.guard.runScheduled();
		expect(await attempt()).toBeNull();
	});

	it("refuses a connection removed during approval", async () => {
		const a = await start();
		await world.guard.db
			.prepare("DELETE FROM connection WHERE organization_id=? AND id=?")
			.bind(world.workspaceId, id)
			.run();
		expect(await finish(a)).toContain(refused);
		expect(world.upstream.track.exchanges).toHaveLength(0);
	});
});
