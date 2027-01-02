import { describe, expect, it } from "vitest";
import {
	address,
	attempt,
	finish,
	refused,
	start,
	trackConnectHooks,
	world,
} from "./track-connect-kit";

trackConnectHooks();

describe("connecting a Track source by approval", () => {
	it.each([
		"endpoint",
		"product",
		"name",
		"key",
		"redirect",
		"timeout",
		"rate limit",
		"long undo",
		"missing deadline",
		"bad deadline",
		"oversized",
	])("refuses a Track response with fault %s", async (fault) => {
		world.upstream.track.behaviour.exchangeFault = fault;
		expect(await finish(await start())).toContain(refused);
		expect(await world.trackRow()).toBeNull();
		expect(await attempt()).toBeNull();
		if (["endpoint", "product", "name", "key", "missing deadline", "bad deadline"].includes(fault))
			expect(world.upstream.track.sources.size).toBe(0);
		expect(world.guard.outbound).not.toContain(`${address}/unexpected`);
	});
});
