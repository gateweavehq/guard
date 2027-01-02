import { describe, expect, it } from "vitest";
import {
	address,
	attempt,
	finish,
	refused,
	savedKey,
	setObserve,
	start,
	trackConnectHooks,
	world,
} from "./track-connect-kit";

trackConnectHooks();

describe("connecting a Track source by approval", () => {
	it.each([200, 400, 429, 500])("records rollback cleanup after undo HTTP %i", async (status) => {
		const track = world.upstream.track;
		track.behaviour.undoStatus = status;
		await world.guard.db
			.prepare(
				"CREATE TRIGGER refuse_source BEFORE INSERT ON track_source BEGIN SELECT RAISE(ABORT,'refused'); END",
			)
			.run();
		expect(await finish(await start())).toContain(refused);
		expect(track.undos).toHaveLength(1);
		expect(await world.trackRow()).toBeNull();
		if (status === 429 || status === 500) {
			expect(await attempt()).toMatchObject({
				status: "undoing",
				undo_attempts: 1,
				undo_status: status,
			});
			expect(track.sources.size).toBe(1);
			track.behaviour.undoStatus = 200;
			await world.guard.runScheduled();
			expect(track.sources.size).toBe(0);
		} else {
			expect(track.sources.size).toBe(status === 200 ? 0 : 1);
		}
		expect(await attempt()).toBeNull();
	});

	it("says that a source it could not remove is still there, on the page and in the job", async () => {
		const track = world.upstream.track;
		track.behaviour.undoStatus = 500;
		await world.guard.db
			.prepare(
				"CREATE TRIGGER refuse_source BEFORE INSERT ON track_source BEGIN SELECT RAISE(ABORT,'refused'); END",
			)
			.run();
		expect(await finish(await start())).toContain(refused);
		const jobOk = () =>
			world.guard.db.prepare("SELECT ok FROM job_run WHERE name = 'track-cleanup'").first("ok");
		await world.guard.runScheduled();
		expect(await jobOk()).toBe(0);
		expect((await world.trackPage()).body.unremoved).toEqual([{ name: "Production", address }]);
		track.behaviour.undoStatus = 200;
		await world.guard.runScheduled();
		expect(await jobOk()).toBe(1);
		expect((await world.trackPage()).body.unremoved).toEqual([]);
	});

	it("reports success when D1 loses the acknowledgement after committing the save", async () => {
		let lost = false;
		setObserve(async (phase) => {
			if (phase === "after") {
				lost = true;
				throw Error();
			}
		});
		expect(await finish(await start())).toContain("Operations");
		expect(lost).toBe(true);
		expect(await attempt()).toMatchObject({
			status: "saved",
			verifier_sealed: null,
			undo_sealed: null,
		});
		expect(await attempt(true)).toBeNull();
		const track = world.upstream.track;
		expect(track.undos).toHaveLength(0);
		expect([...track.sources.keys()]).toEqual([await savedKey()]);
	});
});
