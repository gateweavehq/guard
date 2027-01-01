import { createHmac, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isSealer, sealerFor } from "../src/server/secrets";
import { cloudflareToken, HOURLY, origin, startWorld } from "./connections-world";
import { ACCOUNT_ID } from "./upstreams";

// The signed call about new serious findings, against the built Worker, with the receiver stood in.

const HOUR = 60 * 60 * 1000;
const HOOK = "https://hooks.example.com/guard";

const insight = (id: string, issueClass: string, subject: string, severity: string) => ({
	id,
	issue_class: issueClass,
	subject,
	severity,
});

interface Call {
	headers: Headers;
	body: string;
}

async function setUp() {
	const world = await startWorld({ scheduledClock: true });
	const calls: Call[] = [];
	const receiver = { status: 200, location: "" };
	world.upstream.hosts["hooks.example.com"] = async (request: Request) => {
		calls.push({ headers: request.headers, body: await request.text() });
		return new Response("secret words of the receiver", {
			status: receiver.status,
			headers: receiver.location ? { location: receiver.location } : {},
		});
	};
	const account = world.upstream.addAccount(ACCOUNT_ID, cloudflareToken(1), [
		insight("old", "exposed_rdp_server", "old.example.com", "critical"),
	]);
	const { connection } = await world.connectCloudflare(
		ACCOUNT_ID,
		cloudflareToken(1),
		"Production",
	);
	const change = async (body: object, person = world.owner, slug = world.slug, from = origin) => {
		const response = await world.guard.fetch(`${origin}/api/webhooks/${slug}`, {
			method: "POST",
			headers: { ...person.headers, origin: from },
			body: JSON.stringify(body),
		});
		const text = await response.text();
		return {
			status: response.status,
			text,
			body: JSON.parse(text) as { ok: boolean; secret?: string; error?: string },
		};
	};
	const view = async (person = world.owner) => {
		const response = await world.guard.fetch(`${origin}/api/webhooks/${world.slug}`, {
			headers: person.headers,
		});
		return { status: response.status, text: await response.text() };
	};
	/** From now the account shows these too, and the next hourly run scans it. */
	const find = async (found: ReturnType<typeof insight>[]) => {
		account.insights = [
			insight("old", "exposed_rdp_server", "old.example.com", "critical"),
			...found,
		];
		await new Promise((resolve) => setTimeout(resolve, 5));
		await world.guard.db.prepare("UPDATE connection SET next_scan_at = 0").run();
	};
	const run = (hours = 0) =>
		world.guard.runScheduled(0, HOURLY, new Date(Date.now() + hours * HOUR));
	return { world, calls, receiver, change, view, find, run, connection };
}

/** As the guide says to check it. */
function signed(call: Call, secret: string) {
	const id = call.headers.get("webhook-id");
	const timestamp = call.headers.get("webhook-timestamp");
	const mac = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64"))
		.update(`${id}.${timestamp}.${call.body}`)
		.digest("base64");
	return call.headers.get("webhook-signature") === `v1,${mac}`;
}

const named = (call: Call | undefined) =>
	(JSON.parse(call?.body ?? "{}") as { data: { findings: { subject: string }[] } }).data.findings
		.map((one) => one.subject)
		.sort();

describe("the finding webhook", () => {
	let t: Awaited<ReturnType<typeof setUp>>;
	beforeAll(async () => {
		t = await setUp();
	});
	afterAll(async () => {
		await t.world.guard.dispose();
	});

	let secret = "";

	it("is off until an admin adds an address", async () => {
		await t.find([insight("a", "exposed_rdp_server", "a.example.com", "critical")]);
		await t.run();
		expect(t.calls).toHaveLength(0);
	});

	it("is for owners and admins of the workspace only", async () => {
		const mia = await t.world.addMember("mia");
		const stranger = await t.world.stranger("eve");
		expect((await t.view(mia)).status).toBe(403);
		expect((await t.view(stranger)).status).toBe(404);
		expect((await t.change({ action: "add", url: HOOK }, mia)).status).toBe(403);
		expect((await t.change({ action: "add", url: HOOK }, stranger)).status).toBe(404);
		const elsewhere = await t.change(
			{ action: "add", url: HOOK },
			t.world.owner,
			t.world.slug,
			"https://evil.example",
		);
		expect(elsewhere.status).toBe(403);
	});

	it("shows the section on the settings page to owners and admins only", async () => {
		const page = async (person = t.world.owner) =>
			(
				await t.world.guard.fetch(`${origin}/${t.world.slug}/settings/notifications`, {
					headers: person.headers,
				})
			).text();
		expect(await page()).toContain('id="webhook-heading"');
		const max = await t.world.addMember("max");
		expect(await page(max)).not.toContain('id="webhook-heading"');
	});

	it("refuses an address that is not public https", async () => {
		for (const url of ["http://hooks.example.com/", "https://127.0.0.1/", `${origin}/x`]) {
			expect((await t.change({ action: "add", url })).status, url).toBe(400);
		}
	});

	it("shows the secret once, and seals it", async () => {
		const added = await t.change({ action: "add", url: HOOK });
		expect(added.status, added.text).toBe(200);
		secret = added.body.secret ?? "";
		expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
		const seen = await t.view();
		expect(seen.text).toContain(HOOK);
		expect(seen.text).not.toContain("whsec_");
		const row = await t.world.guard.db.prepare("SELECT * FROM finding_webhook").first();
		expect(JSON.stringify(row)).not.toContain(secret.slice(6));
		expect((await t.change({ action: "add", url: HOOK })).status).toBe(409);
	});

	it("sends a signed test", async () => {
		const tested = await t.change({ action: "test" });
		expect(tested.status, tested.text).toBe(200);
		expect(JSON.parse(t.calls[0]?.body ?? "{}").type).toBe("webhook.test");
		expect(signed(t.calls[0] as Call, secret)).toBe(true);
	});

	it("tells new serious findings once, and nothing from before", async () => {
		t.calls.length = 0;
		await t.run();
		expect(t.calls).toHaveLength(0);
		await t.find([
			insight("b", "exposed_rdp_server", "b.example.com", "critical"),
			insight("c", "exposed_rdp_server", "c.example.com", "critical"),
			insight("d", "exposed_rdp_server", "d.example.com", "low"),
		]);
		await t.run();
		expect(t.calls).toHaveLength(1);
		const call = t.calls[0] as Call;
		expect(signed(call, secret)).toBe(true);
		expect(named(call)).toEqual(["b.example.com", "c.example.com"]);
		const body = JSON.parse(call.body);
		expect(body.type).toBe("finding.new");
		expect(body.data.workspace.slug).toBe(t.world.slug);
		expect(Object.keys(body.data.findings[0]).sort()).toEqual([
			"id",
			"kind",
			"severity",
			"subject",
			"title",
			"url",
		]);
		expect(body.data.findings[0].url).toBe(`${origin}/${t.world.slug}/findings`);
		for (const never of [cloudflareToken(1), cloudflareToken(1).slice(-4), "@example.com"]) {
			expect(call.body).not.toContain(never);
		}
		await t.run(2);
		expect(t.calls).toHaveLength(1);
		expect((await t.view()).text).toContain('"status":"delivered"');
	});

	it("tries again with growing pauses, follows no redirect, and gives up after a day", async () => {
		t.calls.length = 0;
		t.receiver.status = 302;
		t.receiver.location = "https://hooks.example.com/elsewhere";
		await t.find([insight("e", "exposed_rdp_server", "e.example.com", "critical")]);
		const tried: number[] = [];
		for (let hour = 0; hour <= 30; hour++) {
			const before = t.calls.length;
			await t.run(hour);
			if (t.calls.length > before) tried.push(hour);
		}
		expect(tried).toEqual([0, 1, 3, 7, 15, 24]);
		// One call each time: the redirect was not followed. All of them are the same call.
		expect(t.calls).toHaveLength(6);
		expect(new Set(t.calls.map((one) => one.headers.get("webhook-id"))).size).toBe(1);
		expect(new Set(t.calls.map((one) => one.body)).size).toBe(1);
		const seen = (await t.view()).text;
		expect(seen).toContain('"status":"failed"');
		expect(seen).toContain('"givenUp":1');
		expect(seen).not.toContain("secret words");
		t.receiver.status = 200;
		t.receiver.location = "";
	});

	it("names a high finding too", async () => {
		t.calls.length = 0;
		const row = await t.world.guard.db.prepare("SELECT connection_id FROM finding LIMIT 1").first();
		await t.world.guard.db
			.prepare(
				`INSERT INTO finding (id, organization_id, connection_id, fingerprint, source, severity, kind,
					subject, title, url, first_seen_at, last_seen_at, raised_at)
				VALUES ('dep', ?1, ?2, 'dep', 'dependency', 'high', 'GHSA-test', 'pkg@1.0.0 in bun.lock', 'A flaw',
					'https://osv.dev/GHSA-test', ?3, ?3, ?3)`,
			)
			.bind(t.world.workspaceId, row?.connection_id, Date.now())
			.run();
		await t.run();
		expect(named(t.calls[0])).toEqual(["pkg@1.0.0 in bun.lock"]);
	});

	it("checks the address again when sending", async () => {
		t.calls.length = 0;
		await t.world.guard.db
			.prepare("UPDATE finding_webhook SET url = 'http://hooks.example.com/guard'")
			.run();
		await t.find([insight("f", "exposed_rdp_server", "f.example.com", "critical")]);
		await t.run(40);
		expect(t.calls).toHaveLength(0);
		await t.world.guard.db.prepare("UPDATE finding_webhook SET url = ?1").bind(HOOK).run();
		await t.run(42);
		expect(named(t.calls[0])).toEqual(["f.example.com"]);
	});

	it("signs with the new secret after a change, and stops when removed", async () => {
		t.calls.length = 0;
		const rotated = await t.change({ action: "rotate" });
		expect(rotated.body.secret).not.toBe(secret);
		await t.change({ action: "test" });
		expect(signed(t.calls[0] as Call, rotated.body.secret ?? "")).toBe(true);
		expect(signed(t.calls[0] as Call, secret)).toBe(false);
		expect((await t.change({ action: "remove" })).status).toBe(200);
		t.calls.length = 0;
		await t.find([insight("g", "exposed_rdp_server", "g.example.com", "critical")]);
		await t.run(50);
		expect(t.calls).toHaveLength(0);
		const left = t.world.guard.db.prepare("SELECT COUNT(*) AS n FROM webhook_delivery");
		expect(await left.first("n")).toBe(0);
		expect((await t.change({ action: "test" })).status).toBe(409);
	});

	it("never logs the secret or the address, and a scan does not call anyone", async () => {
		const added = await t.change({ action: "add", url: HOOK });
		t.calls.length = 0;
		await t.find([insight("h", "exposed_rdp_server", "h.example.com", "critical")]);
		const scanned = await t.world.act(t.world.owner, { action: "scan", id: t.connection.id });
		expect(scanned.status, scanned.text).toBe(200);
		expect(t.calls).toHaveLength(0);
		t.receiver.status = 500;
		await t.run(52);
		expect(t.calls).toHaveLength(1);
		const logged = t.world.guard.logs.map((line) => line.message).join("\n");
		expect(logged).not.toContain((added.body.secret ?? "").slice(6));
		expect(logged).not.toContain("hooks.example.com");
	});
});

describe("the webhook's secret after SECRETS_KEY changed", () => {
	it("is sealed again under the current key by the daily run", async () => {
		const previous = randomBytes(32).toString("base64");
		const world = await startWorld({ settings: { SECRETS_KEY_PREVIOUS: previous } });
		try {
			const sealer = await sealerFor({ SECRETS_KEY: previous }, world.workspaceId);
			if (!isSealer(sealer)) throw new Error("no sealer");
			const sealed = await sealer.seal(`webhook:${world.workspaceId}`, "whsec_c2VjcmV0");
			await world.guard.db
				.prepare(
					"INSERT INTO finding_webhook (organization_id, url, secret_sealed, created_at) VALUES (?1, ?2, ?3, 0)",
				)
				.bind(world.workspaceId, HOOK, sealed)
				.run();
			await world.guard.runScheduled();
			const current = await sealerFor({ SECRETS_KEY: world.key }, world.workspaceId);
			if (!isSealer(current)) throw new Error("no sealer");
			const row = world.guard.db.prepare("SELECT secret_sealed FROM finding_webhook");
			const now = (await row.first<{ secret_sealed: string }>())?.secret_sealed ?? "";
			expect(await current.open(`webhook:${world.workspaceId}`, now)).toBe("whsec_c2VjcmV0");
			expect(now.startsWith(`v2.${current.keyId}.`)).toBe(true);
		} finally {
			await world.guard.dispose();
		}
	});
});

describe("an account connected after the address was added", () => {
	it("sends nothing of what its first scan found", async () => {
		const t = await setUp();
		expect((await t.change({ action: "add", url: HOOK })).status).toBe(200);
		const second = "b".repeat(32);
		t.world.upstream.addAccount(second, cloudflareToken(2), [
			insight("x", "exposed_rdp_server", "x.example.com", "critical"),
		]);
		await t.world.connectCloudflare(second, cloudflareToken(2), "Second");
		await t.run();
		expect(t.calls).toHaveLength(0);
		await t.world.guard.dispose();
	});
});

describe("a call that could not be sent", () => {
	it("waits, and does not count as the receiver failing", async () => {
		const t = await setUp();
		try {
			expect((await t.change({ action: "add", url: HOOK })).status).toBe(200);
			await t.world.guard.db.prepare("UPDATE finding_webhook SET secret_sealed = 'broken'").run();
			await t.find([insight("a", "exposed_rdp_server", "a.example.com", "critical")]);
			for (const hour of [0, 1, 25, 30]) await t.run(hour);
			expect(t.calls).toHaveLength(0);
			const { db } = t.world.guard;
			expect(
				await db.prepare("SELECT status, response_status FROM webhook_delivery").first(),
			).toEqual({ status: "pending", response_status: null });
			expect(await db.prepare("SELECT gave_up_at FROM finding_webhook").first("gave_up_at")).toBe(
				null,
			);
			expect(await db.prepare("SELECT ok FROM job_run WHERE name = 'webhooks'").first("ok")).toBe(
				0,
			);
		} finally {
			await t.world.guard.dispose();
		}
	});
});

describe("removing the address", () => {
	let t: Awaited<ReturnType<typeof setUp>>;
	beforeAll(async () => {
		t = await setUp();
	});
	afterAll(async () => {
		await t.world.guard.dispose();
	});

	it("is told how many calls still wait", async () => {
		expect((await t.change({ action: "add", url: HOOK })).status).toBe(200);
		t.receiver.status = 500;
		await t.find([insight("w", "exposed_rdp_server", "w.example.com", "critical")]);
		await t.run();
		expect((await t.view()).text).toContain('"waiting":1');
	});
});
