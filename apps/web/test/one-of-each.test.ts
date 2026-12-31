import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkspace, signUp } from "./accounts";
import { startGuard } from "./guard-worker";

// Two invitations of one address at once, or one invitation accepted twice, against the built
// Worker: the database keeps one invitation and one membership, and the other request gets a clear
// answer and never a 500.

const origin = "https://guard.test";

let guard: Awaited<ReturnType<typeof startGuard>>;

beforeAll(async () => {
	// Two copies of the Worker, as isolates in production are: the two requests of a test then
	// read before either has written, which one copy alone does not always do.
	guard = await startGuard(origin, { isolates: 2 });
});

afterAll(async () => {
	await guard?.dispose();
});

let people = 0;
let slugs = 0;

async function newOwner() {
	const owner = await signUp(guard, origin, `owner-${++people}`);
	// Only a person who proved their address has invitations mailed.
	await guard.db
		.prepare("UPDATE user SET email_verified = 1 WHERE id = ?")
		.bind(owner.userId)
		.run();
	const organizationId = await createWorkspace(guard, origin, owner.headers, `once-${++slugs}`);
	return { ...owner, organizationId };
}

function post(path: string, headers: Record<string, string>, body: object, isolate = 0) {
	return guard.fetchIn(isolate, `${origin}/api/auth${path}`, {
		method: "POST",
		headers,
		body: JSON.stringify(body),
	});
}

async function count(sql: string, ...values: unknown[]) {
	const row = await guard.db
		.prepare(`SELECT count(*) AS n FROM ${sql}`)
		.bind(...values)
		.first<{ n: number }>();
	return row?.n;
}

const mailsTo = async (address: string) =>
	(await guard.emails()).filter((sent) => [sent.to].flat().includes(address));

/**
 * The other request of two at once, made certain: its row lands after this one has read and
 * before it writes. The two requests of a real pair only sometimes meet like that in a test.
 */
async function overtaken(table: string, insert: string, run: () => Promise<Response>) {
	await guard.db
		.prepare(
			`CREATE TRIGGER overtaken BEFORE INSERT ON ${table} WHEN new.id <> 'twin' BEGIN ${insert}; END`,
		)
		.run();
	try {
		return await run();
	} finally {
		await guard.db.prepare("DROP TRIGGER overtaken").run();
	}
}

describe("two at once", () => {
	it("makes one invitation and sends no second mail", async () => {
		const owner = await newOwner();
		const email = `guest-${people}@example.com`;
		const invite = (isolate = 0) =>
			post(
				"/organization/invite-member",
				owner.headers,
				{ organizationId: owner.organizationId, email, role: "member" },
				isolate,
			);
		const lost = await overtaken(
			"invitation",
			"INSERT INTO invitation (id, organization_id, email, status, expires_at, inviter_id) VALUES ('twin', new.organization_id, new.email, 'pending', new.expires_at, new.inviter_id)",
			() => invite(),
		);
		expect(lost.status).toBe(409);
		expect(await lost.json()).toMatchObject({ code: "INVITATION_ALREADY_PENDING" });
		expect(await mailsTo(email)).toHaveLength(0);
	});

	it("holds when two copies of the Worker are asked at the same moment, every time", async () => {
		const owner = await newOwner();
		for (let round = 0; round < 6; round++) {
			const email = `race-${people}-${round}@example.com`;
			const invite = (isolate: number) =>
				post(
					"/organization/invite-member",
					owner.headers,
					{ organizationId: owner.organizationId, email, role: "member" },
					isolate,
				);
			const answers = await Promise.all([invite(0), invite(1)]);
			const statuses = answers.map((answer) => answer.status).sort();
			expect(statuses[0]).toBe(200);
			// The other is refused in words, never a fault: "already invited" when it read the
			// first, "just made" when it lost the write.
			expect(statuses[1]).toBeGreaterThanOrEqual(400);
			expect(statuses[1]).toBeLessThan(500);
			expect(await count("invitation WHERE email = ? AND status = 'pending'", email)).toBe(1);
			expect(await mailsTo(email)).toHaveLength(1);
		}
	});

	it("lets an address be invited again once its invitation ran out", async () => {
		const owner = await newOwner();
		const email = `later-${people}@example.com`;
		const invite = () =>
			post("/organization/invite-member", owner.headers, {
				organizationId: owner.organizationId,
				email,
				role: "member",
			});
		expect((await invite()).status).toBe(200);
		await guard.db
			.prepare("UPDATE invitation SET expires_at = 1 WHERE email = ?")
			.bind(email)
			.run();
		expect((await invite()).status).toBe(200);
		expect(await count("invitation WHERE email = ? AND status = 'pending'", email)).toBe(1);
		expect(await count("invitation WHERE email = ? AND status = 'canceled'", email)).toBe(1);
	});

	it("makes one member when an invitation is accepted twice", async () => {
		const owner = await newOwner();
		const guest = await signUp(guard, origin, `guest-${++people}`);
		await guard.db
			.prepare("UPDATE user SET email_verified = 1 WHERE id = ?")
			.bind(guest.userId)
			.run();
		const invited = await post("/organization/invite-member", owner.headers, {
			organizationId: owner.organizationId,
			email: `guest-${people}@example.com`,
			role: "member",
		});
		expect(invited.status).toBe(200);
		const { id: invitationId } = (await invited.json()) as { id: string };
		const lost = await overtaken(
			"member",
			"INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('twin', new.organization_id, new.user_id, 'member', 1)",
			() => post("/organization/accept-invitation", guest.headers, { invitationId }),
		);
		expect(lost.status).toBe(409);
		expect(await lost.json()).toMatchObject({ code: "ALREADY_A_MEMBER" });
		// The refused press put the invitation back, so it can still be accepted. Two presses of
		// accept at once: one membership.
		const both = await Promise.all(
			[0, 1].map((isolate) =>
				post("/organization/accept-invitation", guest.headers, { invitationId }, isolate),
			),
		);
		for (const answer of both) expect(answer.status).toBeLessThan(500);
		expect(
			await count(
				"member WHERE organization_id = ? AND user_id = ?",
				owner.organizationId,
				guest.userId,
			),
		).toBe(1);
	});

	it("keeps one of each of the twins a server holds, and then refuses another", async () => {
		const sql = readFileSync(
			new URL("../migrations/0026_one_of_each.sql", import.meta.url),
			"utf8",
		);
		const run = (statement: string) => guard.db.prepare(statement).run();
		// Back to the schema before the migration, with the twins it could hold.
		await run("DROP INDEX invitation_pending_unique");
		await run("DROP INDEX member_organization_user_unique");
		await run("DROP TRIGGER invitation_expired_makes_way");
		const owner = await newOwner();
		const guest = await signUp(guard, origin, `twin-${++people}`);
		for (const [name, expires] of [
			["soon", 4102444800000],
			["late", 4102444900000],
		] as const) {
			await run(
				`INSERT INTO invitation (id, organization_id, email, status, expires_at, inviter_id) VALUES ('${name}', '${owner.organizationId}', 'twin@example.com', 'pending', ${expires}, '${owner.userId}')`,
			);
		}
		// The guest twice, once as a member and once as an admin; the owner twice as owner.
		await run(
			`INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('plain', '${owner.organizationId}', '${guest.userId}', 'member', 1)`,
		);
		await run(
			`INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('admin', '${owner.organizationId}', '${guest.userId}', 'admin', 2)`,
		);
		await run(
			`INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('owner-twin', '${owner.organizationId}', '${owner.userId}', 'owner', 9999999999999)`,
		);

		for (const statement of sql.split("--> statement-breakpoint")) await run(statement);

		const ids = async (query: string) =>
			(await guard.db.prepare(query).all<{ id: string }>()).results.map((row) => row.id);
		expect(
			await ids(
				"SELECT id FROM invitation WHERE email = 'twin@example.com' AND status = 'pending'",
			),
		).toEqual(["late"]);
		expect(
			await ids(
				"SELECT id FROM invitation WHERE email = 'twin@example.com' AND status = 'canceled'",
			),
		).toEqual(["soon"]);
		expect(await ids(`SELECT id FROM member WHERE user_id = '${guest.userId}'`)).toEqual(["admin"]);
		expect(await ids(`SELECT id FROM member WHERE user_id = '${owner.userId}'`)).not.toContain(
			"owner-twin",
		);
		expect(
			await count("member WHERE organization_id = ? AND role = 'owner'", owner.organizationId),
		).toBe(1);
		await expect(
			run(
				`INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('again', '${owner.organizationId}', '${guest.userId}', 'member', 3)`,
			),
		).rejects.toThrow(/UNIQUE/);
	});
});
