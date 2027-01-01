import { describe, expect, it, vi } from "vitest";

// Every move between a workspace's pages runs the layout's beforeLoad before any loader: a session
// check there made each move wait a round trip before the page's data was asked for. The layout's
// loader checks the session and the membership in one read instead (lib/workspace.ts).
vi.mock("#/lib/workspace", () => ({ getWorkspace: vi.fn() }));

describe("the workspace layout", () => {
	it("asks nothing before its loader", async () => {
		const { Route } = await import("#/routes/$workspace");
		expect(Route.options.beforeLoad).toBeUndefined();
		expect(Route.options.loader).toBeTypeOf("function");
	});

	it("sends somebody signed out to sign in and shows a stranger not found, from the one read", async () => {
		const { Route } = await import("#/routes/$workspace");
		const { getWorkspace } = await import("#/lib/workspace");
		const load = Route.options.loader as (context: unknown) => Promise<unknown>;
		const context = { params: { workspace: "acme" }, location: { href: "/acme/findings" } };

		vi.mocked(getWorkspace).mockResolvedValueOnce("signed-out" as never);
		await expect(load(context)).rejects.toMatchObject({
			options: { to: "/login", search: { redirect: "/acme/findings" } },
		});

		vi.mocked(getWorkspace).mockResolvedValueOnce(null as never);
		await expect(load(context)).rejects.toMatchObject({ isNotFound: true });
	});
});
