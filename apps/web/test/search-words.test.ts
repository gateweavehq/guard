import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloudflareToken, startWorld, type World } from "./connections-world";
import { ACCOUNT_ID } from "./upstreams";

const FINDINGS = [
	{ id: "turkish", subject: "cicek.example", title: "Çiçek İzmir certificate expires" },
	{ id: "thai", subject: "www.shop.example", title: "ใบรับรอง ร้านค้า หมดอายุ" },
	{ id: "chinese", subject: "api.example", title: "证书 即将 过期" },
];

describe("searching findings by words", () => {
	let world: World;

	beforeAll(async () => {
		world = await startWorld();
		const token = cloudflareToken(1);
		world.upstream.addAccount(ACCOUNT_ID, token, []);
		const { connection } = await world.connectCloudflare(ACCOUNT_ID, token, "Üretim hesabı");
		await world.guard.db.batch(
			FINDINGS.map(({ id, subject, title }) =>
				world.guard.db
					.prepare(
						`INSERT INTO finding (id, organization_id, connection_id, fingerprint, source, severity, kind, subject, title, url, first_seen_at, last_seen_at, raised_at)
						VALUES (?1, ?2, ?3, ?1, 'cloudflare', 'low', 'dmarc', ?4, ?5, 'https://dash.cloudflare.com/', 1, 1, 1)`,
					)
					.bind(id, world.workspaceId, connection.id, subject, title),
			),
		);
	});
	afterAll(async () => {
		await world?.dispose();
	});

	const found = async (q: string) => {
		const { body } = await world.findings(new URLSearchParams({ q }).toString());
		return body.groups
			.flatMap((group) => group.members)
			.map((finding) => finding.id)
			.sort();
	};

	it.each([
		["Çiçek", "turkish"],
		["izmir cicek", "turkish"],
		["หมดอายุ ใบรับรอง", "thai"],
		["过期 证书", "chinese"],
		["https://shop.example/", "thai"],
		["www.cicek.example", "turkish"],
		["expires cicek.example", "turkish"],
	])("finds %s", async (q, id) => {
		expect(await found(q)).toEqual([id]);
	});

	it("searches the connection's name", async () => {
		expect(await found("uretim")).toEqual(["chinese", "thai", "turkish"]);
	});

	it("finds nothing when one word is nowhere", async () => {
		expect(await found("cicek nowhere")).toEqual([]);
	});
});
