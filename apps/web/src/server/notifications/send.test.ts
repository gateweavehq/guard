import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createDb } from "../db";
import { faulty, migratedD1 } from "../db/faulty-d1";
import { sendAlerts } from "./send";

// The unsubscribe link is signed with the Worker's secret.
vi.mock("cloudflare:workers", () => ({
	env: { BETTER_AUTH_SECRET: "test-secret-of-enough-length-for-it" },
}));

const now = Date.UTC(2027, 0, 5, 12);
let dispose: () => Promise<void>;
let d1: D1Database;

const run = (sql: string, ...values: unknown[]) =>
	d1
		.prepare(sql)
		.bind(...values)
		.run();

/** A workspace with an owner and one serious finding nobody was told of. */
async function workspace(id: string) {
	await run(
		"INSERT INTO organization (id, name, slug, created_at) VALUES (?1, ?1, ?1, ?2)",
		id,
		now,
	);
	await run(
		"INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, ?1, ?2, 1, ?3, ?3)",
		`${id}-owner`,
		`${id}@example.test`,
		now,
	);
	await run(
		"INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?1, ?2, ?3, 'owner', ?4)",
		`${id}-member`,
		id,
		`${id}-owner`,
		now,
	);
	await run(
		`INSERT INTO connection (id, organization_id, kind, target, name, token_sealed, token_hint,
			added_by, added_at, next_scan_at) VALUES (?1, ?2, 'cloudflare', 'account', 'Main', 'x', 'x', ?3, ?4, ?4)`,
		`${id}-connection`,
		id,
		`${id}-owner`,
		now,
	);
	await run(
		`INSERT INTO finding (id, organization_id, connection_id, fingerprint, source, severity, kind,
			subject, title, url, first_seen_at, last_seen_at, raised_at)
		VALUES (?1, ?2, ?3, ?1, 'dependency', 'critical', 'k', 's', 't', 'u', ?4, ?4, ?4)`,
		`${id}-finding`,
		id,
		`${id}-connection`,
		now - 1000,
	);
}

beforeAll(async () => {
	({ d1, dispose } = await migratedD1("send-alerts-test"));
	await workspace("first");
	await workspace("second");
});
afterAll(() => dispose());

it("a failure after the claim gives it back, and the other workspaces are still told", async () => {
	const errors = vi.spyOn(console, "error").mockImplementation(() => {});
	const { database, state } = faulty(d1);
	const send = vi.fn(async (_email: { to: string }) => {});
	const deps = { db: createDb(database), mailer: { send }, origin: "https://guard.example.test" };
	state.only = /SELECT id, name FROM connection/;
	state.message = "broken";
	state.failures = 1;

	await expect(sendAlerts(deps, now)).resolves.toMatchObject({ sent: 1, ours: 1 });
	expect(send.mock.calls.map(([email]) => email.to)).toEqual(["second@example.test"]);
	expect(errors).toHaveBeenCalledWith("notifications: alert DatabaseError workspace first");

	await expect(sendAlerts(deps, now + 1000)).resolves.toMatchObject({ sent: 1, ours: 0 });
	await sendAlerts(deps, now + 2 * 60 * 60 * 1000);
	expect(send.mock.calls.map(([email]) => email.to)).toEqual([
		"second@example.test",
		"first@example.test",
	]);
	errors.mockRestore();
});
