import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { origin, startWorld, type World } from "./connections-world";

// The workspace's pages check who is signed in, and that they belong, in the layout's one read and
// again in each page's own reads, with no separate session check first (it made every move
// between pages wait a round trip). These are the answers that must stay as they were.
const PAGES = ["findings", "traffic", "protection", "connections", "settings/members"];

describe("a workspace page", () => {
	let world: World;
	beforeAll(async () => {
		world = await startWorld();
	});
	afterAll(async () => {
		await world?.dispose();
	});

	it("sends somebody signed out to sign in, with the way back", async () => {
		for (const page of PAGES) {
			const path = `/${world.slug}/${page}`;
			const response = await world.guard.fetch(`${origin}${path}`, { redirect: "manual" });
			expect(response.status, page).toBe(307);
			const location = new URL(response.headers.get("location") ?? "", origin);
			expect(location.pathname, page).toBe("/login");
			expect(location.searchParams.get("redirect"), page).toContain(path);
		}
	});

	it("shows a person who is not a member that it is not found, and none of its data", async () => {
		const stranger = await world.stranger("not-a-member");
		for (const page of PAGES) {
			const response = await world.page(`/${world.slug}/${page}`, stranger);
			expect(response.text, page).toContain("Workspace not found");
		}
	});

	it("shows a member the page", async () => {
		const response = await world.page(`/${world.slug}/findings`);
		expect(response.status).toBe(200);
		expect(response.text).not.toContain("Workspace not found");
	});
});
