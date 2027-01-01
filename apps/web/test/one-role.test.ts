import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkspace, signUp } from "./accounts";
import { startGuard } from "./guard-worker";

// A person holds one role in a workspace: the pages, the Track connection and the notices read it.

const origin = "https://guard.test";

let guard: Awaited<ReturnType<typeof startGuard>>;

beforeAll(async () => {
	guard = await startGuard(origin);
});

afterAll(async () => {
	await guard?.dispose();
});

const post = (path: string, headers: Record<string, string>, body: object) =>
	guard.fetch(`${origin}/api/auth/organization${path}`, {
		method: "POST",
		headers,
		body: JSON.stringify(body),
	});

describe("one role at a time", () => {
	it("is kept on a change and on an invitation", async () => {
		const owner = await signUp(guard, origin, "one-owner");
		const organizationId = await createWorkspace(guard, origin, owner.headers, "one-role");
		const mate = await signUp(guard, origin, "one-mate");
		await guard.db
			.prepare(
				"INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('mate', ?1, ?2, 'member', 1)",
			)
			.bind(organizationId, mate.userId)
			.run();
		const role = () =>
			guard.db.prepare("SELECT role FROM member WHERE id = 'mate'").first<string>("role");
		const change = (next: string | string[]) =>
			post("/update-member-role", owner.headers, {
				organizationId,
				memberId: "mate",
				role: next,
			});
		const invite = (next: string | string[]) =>
			post("/invite-member", owner.headers, {
				organizationId,
				email: "one-guest@example.com",
				role: next,
			});

		for (const several of [["member", "admin"], "member,admin"]) {
			for (const refused of [await change(several), await invite(several)]) {
				expect(refused.status).toBe(400);
				expect(await refused.json()).toMatchObject({ message: "Give one role at a time." });
			}
		}
		expect(await role()).toBe("member");
		expect(await guard.db.prepare("SELECT count(*) AS n FROM invitation").first<number>("n")).toBe(
			0,
		);

		expect((await change("admin")).status).toBe(200);
		expect(await role()).toBe("admin");
		expect((await invite(["admin"])).status).toBe(200);
	});
});
