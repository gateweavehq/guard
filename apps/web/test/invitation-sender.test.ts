import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkspace, signUp } from "./accounts";
import { startGuard } from "./guard-worker";

// An invitation counts only while its sender may still invite.

const origin = "https://guard.test";

let guard: Awaited<ReturnType<typeof startGuard>>;

beforeAll(async () => {
	guard = await startGuard(origin);
});

afterAll(async () => {
	await guard?.dispose();
});

type Person = Awaited<ReturnType<typeof signUp>>;

function post(path: string, person: Person, body: object) {
	return guard.fetch(`${origin}/api/auth${path}`, {
		method: "POST",
		headers: person.headers,
		body: JSON.stringify(body),
	});
}

const verify = (person: Person) =>
	guard.db.prepare("UPDATE user SET email_verified = 1 WHERE id = ?").bind(person.userId).run();

const roleOf = (person: Person, organizationId: string, role: string) =>
	guard.db
		.prepare("UPDATE member SET role = ? WHERE user_id = ? AND organization_id = ?")
		.bind(role, person.userId, organizationId)
		.run();

/** A workspace with its owner and one admin, both able to send invitation email. */
async function workspace(name: string) {
	const owner = await signUp(guard, origin, `${name}-owner`);
	await verify(owner);
	const id = await createWorkspace(guard, origin, owner.headers, name);
	const admin = await signUp(guard, origin, `${name}-admin`);
	await verify(admin);
	await guard.db
		.prepare(
			"INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'admin', ?)",
		)
		.bind(`m-${name}`, id, admin.userId, Date.now())
		.run();
	return { id, owner, admin };
}

async function invite(sender: Person, organizationId: string, email: string, role = "admin") {
	const response = await post("/organization/invite-member", sender, {
		organizationId,
		email,
		role,
	});
	expect(response.status).toBe(200);
	return ((await response.json()) as { id: string }).id;
}

async function accept(name: string, invitationId: string) {
	const person = await signUp(guard, origin, name);
	await verify(person);
	return post("/organization/accept-invitation", person, { invitationId });
}

const statusOf = async (id: string) =>
	(
		await guard.db
			.prepare("SELECT status FROM invitation WHERE id = ?")
			.bind(id)
			.first<{ status: string }>()
	)?.status;

describe("an invitation whose sender", () => {
	it("is still an admin can be accepted", async () => {
		const { id, admin } = await workspace("stays");
		const invitation = await invite(admin, id, "stays-guest@example.com");
		expect((await accept("stays-guest", invitation)).status).toBe(200);
	});

	it("has been removed no longer counts", async () => {
		const { id, owner, admin } = await workspace("removed");
		const invitation = await invite(admin, id, "removed-guest@example.com");
		const removed = await post("/organization/remove-member", owner, {
			organizationId: id,
			memberIdOrEmail: "removed-admin@example.com",
		});
		expect(removed.status).toBe(200);

		const refused = await accept("removed-guest", invitation);
		expect(refused.status).toBe(400);
		expect(await refused.json()).toMatchObject({ code: "INVITATION_LAPSED" });
	});

	it("is now a member no longer counts", async () => {
		const { id, admin } = await workspace("demoted");
		const invitation = await invite(admin, id, "demoted-guest@example.com");
		await roleOf(admin, id, "member");
		expect((await accept("demoted-guest", invitation)).status).toBe(400);
	});

	it("is no longer an owner cannot bring in an owner", async () => {
		const { id, owner, admin } = await workspace("stepped");
		await roleOf(admin, id, "owner");
		const invitation = await invite(admin, id, "stepped-guest@example.com", "owner");
		await roleOf(admin, id, "admin");
		expect((await accept("stepped-guest", invitation)).status).toBe(400);
		// The owner's own invitations are as good as ever.
		const other = await invite(owner, id, "stepped-other@example.com", "owner");
		expect((await accept("stepped-other", other)).status).toBe(200);
	});

	it("has left can be replaced by someone who may invite", async () => {
		const { id, owner, admin } = await workspace("again");
		const old = await invite(admin, id, "again-guest@example.com");
		expect((await post("/organization/leave", admin, { organizationId: id })).status).toBe(200);

		const fresh = await invite(owner, id, "again-guest@example.com");
		expect(fresh).not.toBe(old);
		expect(await statusOf(old)).toBe("canceled");
		expect((await accept("again-guest", fresh)).status).toBe(200);
	});

	it("has lost the right does not open a closed server", async () => {
		const { id, admin } = await workspace("closed");
		await invite(admin, id, "closed-guest@example.com");
		await invite(admin, id, "closed-other@example.com");
		await guard.db.prepare("UPDATE deployment SET sign_up = 'closed' WHERE id = 1").run();
		const make = (name: string, client: string) =>
			guard.fetch(`${origin}/api/auth/sign-up/email`, {
				method: "POST",
				headers: { "content-type": "application/json", origin, "cf-connecting-ip": client },
				body: JSON.stringify({
					name,
					email: `${name}@example.com`,
					password: "a-long-password",
				}),
			});

		expect((await make("closed-guest", "192.0.2.1")).status).toBe(200);
		await roleOf(admin, id, "member");
		expect((await make("closed-other", "192.0.2.2")).status).toBe(403);
	});
});
