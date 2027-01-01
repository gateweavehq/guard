import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startWorld, type World } from "./connections-world";
import { ACCOUNT_ID } from "./upstreams";

// A scan that is no longer the connection's writes nothing, against the built Worker.

const OLD = "cf-old-token-abcdefghijklmnop1111";
const NEW = "cf-new-token-abcdefghijklmnop2222";

let world: World;
let id: string;
/** Runs once, in the middle of the next scan, before the upstream answers it. */
let meanwhile: ((request: Request) => Promise<boolean>) | undefined;

beforeEach(async () => {
	meanwhile = undefined;
	world = await startWorld();
	world.upstream.addAccount(ACCOUNT_ID, OLD, []);
	id = (await world.connectCloudflare(ACCOUNT_ID, OLD, "Production")).connection.id;
	const { hosts } = world.upstream;
	for (const [host, handler] of Object.entries(hosts)) {
		hosts[host] = async (request: Request) => {
			const step = meanwhile;
			if (step) {
				meanwhile = undefined;
				if (!(await step(request))) meanwhile = step;
			}
			return handler(request);
		};
	}
});
afterEach(async () => {
	await world?.dispose();
});

const scan = () => world.act<{ scanState: string }>(world.owner, { action: "scan", id } as const);
const connection = () =>
	world.guard.db
		.prepare("SELECT last_scan_outcome, scan_started_at FROM connection WHERE id = ?1")
		.bind(id)
		.first<{ last_scan_outcome: string; scan_started_at: number | null }>();

describe("a scan that has lost its claim", () => {
	it("writes no finding, count or outcome over the scan that took it", async () => {
		const account = world.upstream.addAccount(ACCOUNT_ID, OLD, [
			{ id: "i1", issue_class: "dmarc", subject: "a.example", severity: "Low" },
		]);
		account.auditLog = [
			{
				id: "entry-1",
				action: { type: "create", time: new Date(Date.now() - 60_000).toISOString() },
				resource: { product: "members", type: "member", id: "m1" },
			},
		];
		meanwhile = async () => {
			await world.guard.db
				.prepare("UPDATE connection SET scan_started_at = 1 WHERE id = ?1")
				.bind(id)
				.run();
			return true;
		};
		expect((await scan()).status).toBe(409);
		const count = (table: string) =>
			world.guard.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first("n");
		expect(await count("finding")).toBe(0);
		expect(await count("account_change_count")).toBe(0);
		expect((await connection())?.scan_started_at).toBe(1);
	});

	it("does not ask for attention because its token was replaced meanwhile", async () => {
		const account = world.upstream.addAccount(ACCOUNT_ID, OLD, []);
		meanwhile = async () => {
			account.token = NEW;
			const replaced = await world.act<{ scanState: string }>(world.owner, {
				action: "replace-token",
				id,
				token: NEW,
			});
			expect(replaced.body.scanState).toBe("recorded");
			return true;
		};
		await scan();
		expect(await connection()).toEqual({ last_scan_outcome: "ok", scan_started_at: null });
	});
});
