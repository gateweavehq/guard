import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudflareToken, startWorld, type World } from "./connections-world";

let accounts = 0;
const nextAccount = () => (++accounts).toString(16).padStart(32, "c");

const insight = (issue_class: string, subject: string) => ({
	id: `${issue_class}:${subject}`,
	issue_class,
	subject,
	severity: "moderate",
});

describe("asking the site about HTTPS and HSTS", () => {
	let world: World;
	beforeAll(async () => {
		world = await startWorld();
		world.upstream.publicDns.names = [];
	});
	afterAll(async () => {
		await world?.dispose();
	});

	/** Stands in for a site; returns what was asked of it. */
	function site(name: string, answer: (url: URL) => Response) {
		const asked: string[] = [];
		world.upstream.hosts[name] = (request) => {
			asked.push(`${request.method} ${request.url}`);
			return answer(new URL(request.url));
		};
		world.upstream.publicDns.names?.push(name);
		return asked;
	}
	const safe = (url: URL) =>
		url.protocol === "http:"
			? new Response(null, { status: 301, headers: { location: `https://${url.host}/` } })
			: new Response(null, { headers: { "strict-transport-security": "max-age=600" } });
	const bare = () => new Response(null);

	async function connect(zone: string, subjects: string[], kinds: string[]) {
		const account = nextAccount();
		const token = cloudflareToken(accounts);
		const insights = subjects.flatMap((subject) => kinds.map((kind) => insight(kind, subject)));
		world.upstream.addAccount(account, token, insights);
		world.upstream.addZone(account, zone);
		const { connection } = await world.connectCloudflare(account, token);
		return connection.id;
	}
	const rows = async (connectionId: string) =>
		(
			await world.guard.db
				.prepare(
					`SELECT kind, subject, severity, resolved_at, dismissed_at, site_state, site_note
					FROM finding WHERE connection_id = ?1 ORDER BY subject, kind`,
				)
				.bind(connectionId)
				.all<{
					kind: string;
					subject: string;
					severity: string;
					resolved_at: number | null;
					dismissed_at: number | null;
					site_state: string | null;
					site_note: string | null;
				}>()
		).results;

	it("resolves what the site does itself, with a note, and opens it when that stops", async () => {
		let answer = safe;
		const asked = site("www.done.example", (url) => answer(url));
		const id = await connect(
			"done.example",
			["www.done.example"],
			["always_https_not_enabled", "tls_not_enabled", "hsts_not_enabled"],
		);
		for (const row of await rows(id)) {
			expect(row.resolved_at, row.kind).not.toBeNull();
			expect(row.dismissed_at).toBeNull();
			expect(row.site_note).toMatch(/^The site does this itself: /);
		}
		expect(asked.sort()).toEqual([
			"HEAD http://www.done.example/",
			"HEAD https://www.done.example/",
		]);
		const resolved = (await world.findings("status=resolved")).body.groups.flatMap(
			(group) => group.members,
		);
		expect(resolved.find((one) => one.subject === "www.done.example")?.siteNote).toMatch(
			/The site does this itself/,
		);

		// An uncertain check changes nothing.
		const before = await rows(id);
		answer = () => new Response(null, { status: 503 });
		await world.scanDue([id]);
		expect(await rows(id)).toEqual(before);

		answer = bare;
		await world.scanDue([id]);
		const reopened = await rows(id);
		expect(reopened.map((row) => [row.kind, row.resolved_at === null])).toEqual([
			["always_https_not_enabled", true],
			["hsts_not_enabled", true],
			["tls_not_enabled", false],
		]);
		expect(reopened[0]?.site_note).toMatch(/^Seen at the site: /);

		// It comes back once: one good check is not yet enough to close it again.
		answer = safe;
		await world.scanDue([id]);
		expect((await rows(id))[0]).toMatchObject({ resolved_at: null, site_state: "confirming" });
		answer = bare;
		await world.scanDue([id]);
		expect((await rows(id))[0]).toMatchObject({ resolved_at: null, site_state: "flapped" });
		answer = safe;
		await world.scanDue([id]);
		await world.scanDue([id]);
		expect((await rows(id))[0]?.resolved_at).not.toBeNull();
	});

	it("keeps a name that does not answer open at low severity, and says so", async () => {
		const id = await connect("gone.example", ["old.gone.example"], ["hsts_not_enabled"]);
		expect(await rows(id)).toMatchObject([
			{ resolved_at: null, severity: "low", site_note: "This name does not answer." },
		]);
	});

	it("leaves a finding as Cloudflare says it when the check fails", async () => {
		site("busy.fail.example", () => new Response(null, { status: 429 }));
		const id = await connect("fail.example", ["busy.fail.example"], ["hsts_not_enabled"]);
		expect(await rows(id)).toMatchObject([
			{ resolved_at: null, severity: "moderate", site_note: null },
		]);
	});

	it("asks no name outside the account's zones, and no other kind", async () => {
		const outside = site("www.outside.example", safe);
		const other = site("www.mine.example", safe);
		await connect("zone.example", ["www.outside.example"], ["hsts_not_enabled"]);
		await connect("mine.example", ["www.mine.example"], ["dmarc_not_enabled"]);
		expect([...outside, ...other]).toEqual([]);
	});

	it("shows a name whose zone left the account at low severity, and as it was once the zone is back", async () => {
		const account = nextAccount();
		const token = cloudflareToken(accounts);
		const fake = world.upstream.addAccount(account, token, [
			insight("hsts_not_enabled", "www.left.example"),
		]);
		world.upstream.addZone(account, "here.example");
		const { connection } = await world.connectCloudflare(account, token);
		const id = connection.id;
		const left = {
			resolved_at: null,
			severity: "low",
			site_note: "This name is not in a zone of this account any more.",
		};
		expect(await rows(id)).toMatchObject([left]);

		// A zone in a status the list doesn't know fails the listing: then nothing changes.
		world.upstream.addZone(account, "odd.example", { status: "odd" as never });
		await world.scanDue([id]);
		expect(await rows(id)).toMatchObject([left]);
		fake.zones.pop();
		await world.scanDue([id]);
		expect(await rows(id)).toMatchObject([left]);

		// Back in the account, in any status: asked again, and as Cloudflare says it.
		site("www.left.example", bare);
		world.upstream.addZone(account, "left.example");
		await world.scanDue([id]);
		expect(await rows(id)).toMatchObject([
			{ resolved_at: null, severity: "moderate", site_note: expect.stringMatching(/^Seen at/) },
		]);
	});

	it("keeps to its limit with 500 names, and takes the others at the next scan", async () => {
		const names = Array.from({ length: 500 }, (_, n) => `n${n}.many.example`);
		const asked = new Set<string>();
		let requests = 0;
		for (const name of names) {
			site(name, (url) => {
				asked.add(url.hostname);
				requests++;
				return safe(url);
			});
		}
		const id = await connect("many.example", names, [
			"always_https_not_enabled",
			"hsts_not_enabled",
		]);
		expect(asked.size).toBe(100);
		expect(requests).toBe(200);
		await world.scanDue([id]);
		expect(asked.size).toBe(200);
		expect(requests).toBe(400);
		const all = await rows(id);
		expect(all).toHaveLength(1000);
		expect(all.filter((row) => row.resolved_at !== null)).toHaveLength(400);
	}, 120_000);
});
