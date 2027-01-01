import { afterAll, beforeAll, expect, it } from "vitest";
import { signUp } from "./accounts";
import { startGuard } from "./guard-worker";

// On an open server the account that runs it can be deleted, and another account runs it next.

const origin = "https://guard.test";
let guard: Awaited<ReturnType<typeof startGuard>>;

beforeAll(async () => {
	guard = await startGuard(origin);
});
afterAll(async () => {
	await guard?.dispose();
});

it("tells the owner who runs the server after them, before they delete", async () => {
	const owner = await signUp(guard, origin, "first");
	await guard.db.prepare("UPDATE deployment SET sign_up = 'open' WHERE id = 1").run();
	const page = async () =>
		(await guard.fetch(`${origin}/settings/account`, { headers: owner.headers })).text();
	expect(await page()).toContain("The next account made will run it.");

	const heir = await signUp(guard, origin, "second");
	await signUp(guard, origin, "third");
	expect(await page()).toContain("second@example.com");
	expect(await page()).not.toContain("third@example.com");

	const deleted = await guard.fetch(`${origin}/api/auth/account/delete`, {
		method: "POST",
		headers: owner.headers,
		body: JSON.stringify({ password: "a-long-password" }),
	});
	expect(deleted.status).toBe(200);
	const row = await guard.db.prepare("SELECT owner_id FROM deployment").first();
	expect(row).toEqual({ owner_id: heir.userId });
});
