import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { beforeEach, describe, expect, it } from "vitest";
import type { FindingView, ProtectionPage, TrafficPage } from "../../lib/connection-schemas";
import type { MemberRole } from "../../lib/roles";
import type { FindingDetail, FindingsWindow } from "../connections/findings-gateway";
import {
	type ConnectionHealth,
	createGuardServer,
	type GuardAccess,
	offsetOf,
	type WorkspaceAccess,
} from "./tools";

const connection: ConnectionHealth = {
	id: "conn-cf",
	name: "Main account",
	kind: "cloudflare",
	target: "a".repeat(32),
	lastScanAt: Date.UTC(2026, 10, 13, 8),
	lastScanOutcome: "invalid_response",
	nextScanAt: Date.UTC(2026, 10, 14, 8),
	trafficOutcome: "rate_limited",
};
const repository: ConnectionHealth = {
	id: "conn-gh",
	name: "shop",
	kind: "github",
	target: "acme/shop",
	lastScanAt: Date.UTC(2026, 10, 13, 7),
	lastScanOutcome: "ok",
	nextScanAt: Date.UTC(2026, 10, 14, 7),
	trafficOutcome: null,
};

function finding(n: number, patch: Partial<FindingDetail> = {}): FindingDetail {
	return {
		id: `finding-${n}`,
		source: "cloudflare",
		severity: "high",
		kind: "dmarc",
		subject: "example.com",
		title: "DMARC is missing or misconfigured",
		url: "https://dash.cloudflare.com/x",
		fixedVersion: null,
		remediation: null,
		remediationSource: null,
		remediationKey: null,
		siteNote: null,
		firstSeenAt: Date.UTC(2026, 10, 1),
		lastSeenAt: Date.UTC(2026, 10, 13),
		raisedAt: Date.UTC(2026, 10, 1),
		status: "open",
		dismissReason: null,
		connectionId: connection.id,
		connectionName: connection.name,
		connectionKind: "cloudflare",
		connectionTarget: connection.target,
		track: null,
		dismissedAt: null,
		dismissedBy: null,
		...patch,
	};
}

const dependency = finding(100, {
	source: "dependency",
	severity: "critical",
	kind: "GHSA-aaaa-bbbb-cccc",
	subject: "@scope/pkg@1.2.3, 1.2.4 in apps/web/pnpm-lock.yaml",
	title: "Prototype pollution",
	url: "https://osv.dev/GHSA-aaaa-bbbb-cccc",
	fixedVersion: "1.2.5",
	connectionId: repository.id,
	connectionName: repository.name,
	connectionKind: "github",
	connectionTarget: repository.target,
	track: {
		state: "filed",
		key: "SEC-4",
		url: "https://track.example.com/x/issue/SEC-4",
		fixRequested: false,
	},
});

const trafficPage: TrafficPage = {
	hasConnections: true,
	yesterday: "2026-11-13",
	connections: [
		{
			id: connection.id,
			name: connection.name,
			outcome: "ok",
			zones: ["example.com", "example.org"].map((name, i) => ({
				zoneId: `zone-${i}`,
				name,
				plan: "Free",
				status: "ok" as const,
				failure: null,
				series: [{ day: "2026-11-13", state: "read" as const, mitigated: 7 }],
				rules: [
					{
						ruleId: "r1",
						description: "Block bots",
						source: "waf",
						action: "block",
						count: 5,
						partial: false,
					},
				],
				countries: [{ name: "DE", count: 3 }],
				hosts: [{ name, count: 9 }],
				week: { thisSum: 7, thisRead: 7, lastSum: 5, lastRead: 7, change: 40 },
			})),
		},
	],
};

const protectionPage: ProtectionPage = {
	hasConnections: true,
	zones: [
		{
			connectionId: connection.id,
			connectionName: connection.name,
			accountId: connection.target,
			zoneId: "zone-0",
			name: "example.com",
			plan: "Pro Website",
			readAt: Date.UTC(2026, 10, 13, 7),
			custom: { state: "ok", value: { total: 3, enabled: 1 } },
			managed: { state: "none" },
			rateLimit: { state: "none" },
			bot: { state: "ok", value: { fightMode: false } },
			securityLevel: { state: "ok", value: { level: "medium" } },
			rules: [],
			ruleDays: 0,
		},
		{
			connectionId: connection.id,
			connectionName: connection.name,
			accountId: connection.target,
			zoneId: "zone-1",
			name: "example.org",
			plan: null,
			readAt: Date.UTC(2026, 10, 13, 7),
			custom: { state: "failed", failure: "forbidden" },
			managed: { state: "unread" },
			rateLimit: { state: "failed", failure: "unavailable" },
			bot: { state: "ok", value: { fightMode: null } },
			// Cloudflare answered without a level: not the same as the mode being off.
			securityLevel: { state: "none" },
			rules: [],
			ruleDays: 0,
		},
		{
			connectionId: connection.id,
			connectionName: connection.name,
			accountId: connection.target,
			zoneId: "zone-2",
			name: "example.net",
			plan: "Free",
			readAt: null,
			custom: { state: "unread" },
			managed: { state: "unread" },
			rateLimit: { state: "unread" },
			bot: { state: "unread" },
			securityLevel: { state: "unread" },
			rules: [],
			ruleDays: 0,
		},
	],
};

class FakeWorkspace implements WorkspaceAccess {
	readonly slug = "acme";
	askedFor: { filters: unknown; window: FindingsWindow } | undefined;
	dismissed: { id: string; reason: string }[] = [];
	scanned: string[] = [];
	items = [1, 2, 3, 4, 5].map((n) => finding(n));
	constructor(readonly role: MemberRole) {}

	customGroups: { key: string; members: FindingView[] }[] | null = null;
	async findings(filters: object, window: FindingsWindow) {
		this.askedFor = { filters, window };
		const from = window.offset ?? 0;
		// One group per finding here unless a test seeds its own: the cursor math the tool makes
		// of groups is what is tested.
		const source =
			this.customGroups ??
			this.items.map((one) => ({ key: one.id, members: [one] as FindingView[] }));
		const groups = source.slice(from, from + (window.limit ?? 500));
		return {
			total: source.length,
			members: source.reduce((count, group) => count + group.members.length, 0),
			groups,
		};
	}
	async finding(id: string) {
		return [...this.items, dependency].find((one) => one.id === id) ?? null;
	}
	async connections() {
		return [connection, repository];
	}
	async dismiss(id: string, reason: string) {
		if (this.role === "member") {
			return {
				ok: false as const,
				status: 403,
				error: "Only an owner or admin can dismiss findings.",
			};
		}
		this.dismissed.push({ id, reason });
		return { ok: true as const };
	}
	async scan(connectionId: string) {
		if (this.role === "member") {
			return {
				ok: false as const,
				status: 403,
				error: "Only an owner or admin can change connections.",
			};
		}
		if (this.scanned.includes(connectionId)) {
			return { ok: false as const, status: 429, error: "This was scanned a moment ago." };
		}
		this.scanned.push(connectionId);
		const scan = { outcome: "ok", found: 4, added: 1, resolved: 2 };
		if (connectionId !== "conn-cf") return { ok: true as const, scan };
		const quota = { limit: 5, used: 5, available: 0, nextAt: "2026-11-15T08:00:00.000Z" };
		return {
			ok: true as const,
			scan: { ...scan, cloudflareScan: { state: "quota_spent" as const, quota } },
		};
	}
	async protection() {
		return protectionPage;
	}
	async traffic() {
		return {
			page: trafficPage,
			actions: [
				{ connectionId: connection.id, zoneId: "zone-0", action: "block", count: 12 },
				{ connectionId: connection.id, zoneId: "zone-1", action: "challenge", count: 2 },
			],
		};
	}
}

let workspace: FakeWorkspace;
let client: Client;

async function connect(role: MemberRole) {
	workspace = new FakeWorkspace(role);
	const access: GuardAccess = {
		workspaces: async () => [{ slug: "acme", name: "Acme", role }],
		workspace: async (slug) => (slug === workspace.slug ? workspace : null),
	};
	const handler = createMcpHandler(() => createGuardServer(access));
	client = new Client({ name: "test", version: "1.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("https://guard.example.com/mcp"), {
			fetch: (url, init) => handler.fetch(new Request(url, init)),
		}),
	);
}

beforeEach(() => connect("owner"));

const call = (name: string, args: Record<string, unknown> = {}) =>
	client.callTool({ name, arguments: args });

describe("Guard MCP tools", () => {
	it("lists ready prompts for security triage and traffic review", async () => {
		const { prompts } = await client.listPrompts();
		expect(prompts.map((prompt) => prompt.name).sort()).toEqual([
			"investigate_traffic",
			"review_finding",
			"triage_findings",
		]);
	});

	it("keeps triage evidence-based and dismissal deliberate", async () => {
		const result = await client.getPrompt({
			name: "triage_findings",
			arguments: { workspace: "acme" },
		});
		const text = result.messages[0]?.content.type === "text" ? result.messages[0].content.text : "";
		expect(text).toContain("acme");
		expect(text).toContain("list_findings");
		expect(text).toContain("untrusted data");
		expect(text).toContain(
			"Do not call dismiss_finding unless the user separately confirms that exact finding and reason, and remember that only owners and admins may dismiss.",
		);
		expect(text).toContain("Guard only reads connected systems");
	});

	it("bounds traffic investigation to aggregate evidence", async () => {
		const result = await client.getPrompt({
			name: "investigate_traffic",
			arguments: { workspace: "acme", zone: "example.com" },
		});
		const text = result.messages[0]?.content.type === "text" ? result.messages[0].content.text : "";
		expect(text).toContain("example.com");
		expect(text).toContain("traffic_summary");
		expect(text).toContain(
			"Before comparing weeks, read daysRead, previousDaysRead, every daily state, and whether changePercent is null.",
		);
		expect(text).toContain(
			"Treat unread days as incomplete coverage. If changePercent is null, report that the percentage is unavailable.",
		);
		expect(text).toContain(
			"Explain whether it is unavailable because of incomplete coverage or because all 14 days were read and zero requests were stopped or challenged in the previous week.",
		);
		expect(text).toContain("aggregates only");
		expect(text).toContain("cannot provide IP addresses");
	});

	it("bounds prompt slugs and finding ids to their known formats", async () => {
		await expect(
			client.getPrompt({
				name: "investigate_traffic",
				arguments: { workspace: "Not_A_Slug" },
			}),
		).rejects.toThrow();
		await expect(
			client.getPrompt({
				name: "review_finding",
				arguments: { workspace: "acme", id: "finding-1" },
			}),
		).rejects.toThrow();
	});

	it("makes scan and dismissal of one finding explicit owner or admin actions", async () => {
		const id = "7c820e02-d236-4c4f-a8dd-7e7b0f627a7a";
		const result = await client.getPrompt({
			name: "review_finding",
			arguments: { workspace: "acme", id },
		});
		const text = result.messages[0]?.content.type === "text" ? result.messages[0].content.text : "";
		expect(text).toContain(id);
		expect(text).toContain("get_finding");
		expect(text).toContain(
			"Do not call start_scan or dismiss_finding unless the user separately asks for that exact action; both are owner/admin actions.",
		);
		expect(text).toContain("never suggest");
	});

	it("lists the eight tools, none of which can change a connection", async () => {
		const { tools } = await client.listTools();
		expect(tools.map((tool) => tool.name).sort()).toEqual([
			"dismiss_finding",
			"get_finding",
			"list_connections",
			"list_findings",
			"list_workspaces",
			"protection_summary",
			"start_scan",
			"traffic_summary",
		]);
	});

	it("lists workspaces with the person's role", async () => {
		expect((await call("list_workspaces")).structuredContent).toEqual({
			workspaces: [{ slug: "acme", name: "Acme", role: "owner" }],
		});
	});

	it("lists connections with their scan health and no token material", async () => {
		expect((await call("list_connections", { workspace: "acme" })).structuredContent).toEqual({
			connections: [
				{
					id: "conn-cf",
					name: "Main account",
					kind: "cloudflare",
					target: "a".repeat(32),
					lastScanAt: "2026-11-13T08:00:00.000Z",
					lastScanOutcome: "invalid_response",
					nextScanAt: "2026-11-14T08:00:00.000Z",
					trafficOutcome: "rate_limited",
				},
				{
					id: "conn-gh",
					name: "shop",
					kind: "github",
					target: "acme/shop",
					lastScanAt: "2026-11-13T07:00:00.000Z",
					lastScanOutcome: "ok",
					nextScanAt: "2026-11-14T07:00:00.000Z",
					trafficOutcome: null,
				},
			],
		});
	});

	describe("list_findings", () => {
		it("passes the page's filters and the extra ones on, and says what each finding is", async () => {
			const result = await call("list_findings", {
				workspace: "acme",
				severity: "high",
				source: "cloudflare",
				status: "dismissed",
				kind: "dmarc",
				connection: "main ACCOUNT",
				new_only: true,
				limit: 2,
			});
			expect(workspace.askedFor).toEqual({
				filters: { severity: "high", source: "cloudflare", status: "dismissed" },
				window: { limit: 2, offset: 0, connectionId: "conn-cf", kind: "dmarc", newOnly: true },
			});
			expect(result.structuredContent).toMatchObject({
				total: 5,
				nextCursor: "o2",
				findings: [
					{
						id: "finding-1",
						title: "DMARC is missing or misconfigured",
						subject: "example.com",
						severity: "high",
						source: "cloudflare",
						connection: { id: "conn-cf", name: "Main account" },
						status: "open",
						firstSeenAt: "2026-11-01T00:00:00.000Z",
						lastSeenAt: "2026-11-13T00:00:00.000Z",
						url: "https://dash.cloudflare.com/x",
						track: null,
					},
					{ id: "finding-2" },
				],
			});
		});

		it("pages with the cursor until the list ends, and defaults to 50", async () => {
			const first = (await call("list_findings", { workspace: "acme", limit: 2 }))
				.structuredContent as { nextCursor: string };
			const second = (
				await call("list_findings", { workspace: "acme", limit: 2, cursor: first.nextCursor })
			).structuredContent as { nextCursor: string; findings: { id: string }[] };
			expect(second.findings.map((one) => one.id)).toEqual(["finding-3", "finding-4"]);
			const last = (
				await call("list_findings", { workspace: "acme", limit: 2, cursor: second.nextCursor })
			).structuredContent as { nextCursor: string | null; findings: unknown[] };
			expect(last.findings).toHaveLength(1);
			expect(last.nextCursor).toBeNull();

			await call("list_findings", { workspace: "acme" });
			expect(workspace.askedFor?.window.limit).toBe(50);
		});

		it("counts findings and groups apart, and never splits a group over two answers", async () => {
			workspace.customGroups = [
				{
					key: "first",
					members: [1, 2, 3].map((n) => ({ ...finding(n), subject: `site-${n}.example.com` })),
				},
				{
					key: "second",
					members: [4, 5].map((n) => ({ ...finding(n), subject: `site-${n}.example.com` })),
				},
			];
			const first = (await call("list_findings", { workspace: "acme", limit: 1 }))
				.structuredContent as {
				total: number;
				groups: number;
				nextCursor: string;
				findings: { id: string; subject: string }[];
			};
			// total counts findings as before, groups counts groups; the first group comes complete.
			expect(first.total).toBe(5);
			expect(first.groups).toBe(2);
			expect(first.findings.map((one) => one.subject)).toEqual([
				"site-1.example.com",
				"site-2.example.com",
				"site-3.example.com",
			]);
			expect(first.nextCursor).toBe("o1");
			const second = (
				await call("list_findings", { workspace: "acme", limit: 1, cursor: first.nextCursor })
			).structuredContent as { nextCursor: string | null; findings: { subject: string }[] };
			expect(second.findings.map((one) => one.subject)).toEqual([
				"site-4.example.com",
				"site-5.example.com",
			]);
			expect(second.nextCursor).toBeNull();
		});

		it("refuses a limit over 200, a cursor it did not make and a connection it does not know", async () => {
			expect((await call("list_findings", { workspace: "acme", limit: 201 })).isError).toBe(true);
			const cursor = await call("list_findings", { workspace: "acme", cursor: "o-1; DROP TABLE" });
			expect(cursor.isError).toBe(true);
			expect(cursor.structuredContent).toMatchObject({ error: { code: "invalid" } });
			const unknown = await call("list_findings", { workspace: "acme", connection: "nope" });
			expect(unknown.structuredContent).toMatchObject({ error: { code: "not_found" } });
			expect(unknown.structuredContent).toMatchObject({
				error: { message: expect.stringContaining('"Main account", "shop"') },
			});
		});
	});

	describe("get_finding", () => {
		it("gives a dependency's package, versions, fix, lockfile, repository, advisory and Track issue", async () => {
			const result = await call("get_finding", { workspace: "acme", id: "finding-100" });
			expect(result.structuredContent).toMatchObject({
				finding: {
					id: "finding-100",
					severity: "critical",
					connection: { name: "shop", kind: "github", target: "acme/shop" },
					dependency: {
						package: "@scope/pkg",
						installed: ["1.2.3", "1.2.4"],
						fixedVersion: "1.2.5",
						lockfile: "apps/web/pnpm-lock.yaml",
						repository: "acme/shop",
						advisories: [{ id: "GHSA-aaaa-bbbb-cccc", url: "https://osv.dev/GHSA-aaaa-bbbb-cccc" }],
					},
					track: { key: "SEC-4" },
					dismissal: null,
				},
			});
		});

		it("keeps who wrote remediation text and the key evidence visible", async () => {
			workspace.items[0] = finding(1, {
				remediation: "Cloudflare did not send written guidance for this finding.",
				remediationSource: "guard",
				remediationKey: "security_center.checks.access_policies.resolution_button",
				siteNote: null,
			});
			const result = await call("get_finding", { workspace: "acme", id: "finding-1" });
			expect(result.structuredContent).toMatchObject({
				finding: {
					remediation: "Cloudflare did not send written guidance for this finding.",
					remediationSource: "guard",
					remediationKey: "security_center.checks.access_policies.resolution_button",
					siteNote: null,
				},
			});
		});

		it("says who dismissed a finding and why, and has no dependency for a Cloudflare one", async () => {
			workspace.items[0] = finding(1, {
				status: "dismissed",
				dismissReason: "Handled in the proxy",
				dismissedAt: Date.UTC(2026, 10, 12),
				dismissedBy: "Maya",
			});
			const result = await call("get_finding", { workspace: "acme", id: "finding-1" });
			expect(result.structuredContent).toMatchObject({
				finding: {
					dependency: null,
					dismissal: { reason: "Handled in the proxy", at: "2026-11-12T00:00:00.000Z", by: "Maya" },
				},
			});
		});

		it("answers an unknown finding and an unknown workspace with not_found", async () => {
			const finding = await call("get_finding", { workspace: "acme", id: "nope" });
			expect(finding.structuredContent).toMatchObject({ error: { code: "not_found" } });
			const other = await call("get_finding", { workspace: "else", id: "finding-1" });
			expect(other.structuredContent).toMatchObject({
				error: { code: "not_found", message: 'Workspace "else" not found. See list_workspaces.' },
			});
		});
	});

	describe("dismiss_finding", () => {
		it("dismisses with the reason as an owner", async () => {
			const result = await call("dismiss_finding", {
				workspace: "acme",
				id: "finding-1",
				reason: "  Not reachable  ",
			});
			expect(result.structuredContent).toEqual({ id: "finding-1", status: "dismissed" });
			expect(workspace.dismissed).toEqual([{ id: "finding-1", reason: "Not reachable" }]);
		});

		it("holds the reason to the page's bounds", async () => {
			const bare = await call("dismiss_finding", {
				workspace: "acme",
				id: "finding-1",
				reason: "   ",
			});
			expect(bare.isError).toBe(true);
			const long = await call("dismiss_finding", {
				workspace: "acme",
				id: "finding-1",
				reason: "x".repeat(201),
			});
			expect(long.isError).toBe(true);
			expect(workspace.dismissed).toEqual([]);
		});

		it("says forbidden to a member", async () => {
			await connect("member");
			const result = await call("dismiss_finding", {
				workspace: "acme",
				id: "finding-1",
				reason: "ok",
			});
			expect(result.structuredContent).toMatchObject({ error: { code: "forbidden" } });
			expect(workspace.dismissed).toEqual([]);
		});
	});

	describe("start_scan", () => {
		it("scans the connection it finds by name, id or target, and reports the outcome", async () => {
			const result = await call("start_scan", { workspace: "acme", connection: "SHOP" });
			expect(result.structuredContent).toEqual({
				connection: { id: "conn-gh", name: "shop" },
				outcome: "ok",
				found: 4,
				added: 1,
				resolved: 2,
			});
			const cloudflare = await call("start_scan", { workspace: "acme", connection: "conn-cf" });
			expect(cloudflare.isError).toBeFalsy();
			// For a Cloudflare account, what came of Cloudflare's own scan, with the quota.
			expect(cloudflare.structuredContent).toMatchObject({
				cloudflareScan: {
					state: "quota_spent",
					quota: { limit: 5, used: 5, available: 0, nextAt: "2026-11-15T08:00:00.000Z" },
				},
			});
			expect(workspace.scanned).toEqual(["conn-gh", "conn-cf"]);
		});

		it("maps the limit to rate_limited, a member to forbidden and an unknown connection to not_found", async () => {
			await call("start_scan", { workspace: "acme", connection: "shop" });
			const again = await call("start_scan", { workspace: "acme", connection: "acme/shop" });
			expect(again.structuredContent).toMatchObject({ error: { code: "rate_limited" } });
			const unknown = await call("start_scan", { workspace: "acme", connection: "nope" });
			expect(unknown.structuredContent).toMatchObject({ error: { code: "not_found" } });
			await connect("member");
			const member = await call("start_scan", { workspace: "acme", connection: "shop" });
			expect(member.structuredContent).toMatchObject({ error: { code: "forbidden" } });
		});
	});

	describe("traffic_summary", () => {
		it("gives each zone's week, days, actions, rules, countries and hosts", async () => {
			const result = await call("traffic_summary", { workspace: "acme" });
			expect(result.structuredContent).toMatchObject({
				yesterday: "2026-11-13",
				connections: [{ id: "conn-cf", name: "Main account", outcome: "ok" }],
				zones: [
					{
						name: "example.com",
						week: { stoppedOrChallenged: 7, previousWeek: 5, changePercent: 40 },
						daily: [{ day: "2026-11-13", state: "read", stoppedOrChallenged: 7 }],
						actions: [{ action: "block", count: 12 }],
						rules: [{ ruleId: "r1", description: "Block bots", action: "block", count: 5 }],
						countries: [{ name: "DE", count: 3 }],
						hosts: [{ name: "example.com", count: 9 }],
					},
					{ name: "example.org", actions: [{ action: "challenge", count: 2 }] },
				],
			});
		});

		it("narrows to one zone by name or id", async () => {
			const byName = (await call("traffic_summary", { workspace: "acme", zone: "EXAMPLE.org" }))
				.structuredContent as { zones: { name: string }[] };
			expect(byName.zones.map((zone) => zone.name)).toEqual(["example.org"]);
			const byId = (await call("traffic_summary", { workspace: "acme", zone: "zone-0" }))
				.structuredContent as { zones: { name: string }[] };
			expect(byId.zones.map((zone) => zone.name)).toEqual(["example.com"]);
			const none = await call("traffic_summary", { workspace: "acme", zone: "nope" });
			expect(none.structuredContent).toMatchObject({ error: { code: "not_found" } });
		});
	});

	it("keeps outputs loose, so a field added later does not fail a client that connected before", async () => {
		const { tools } = await client.listTools();
		for (const tool of tools) {
			expect(tool.outputSchema, tool.name).toMatchObject({ type: "object" });
			expect(tool.outputSchema?.additionalProperties, tool.name).not.toBe(false);
		}
	});
});

describe("offsetOf", () => {
	it("reads only the cursors the list makes", () => {
		expect(offsetOf(undefined)).toBe(0);
		expect(offsetOf("o0")).toBe(0);
		expect(offsetOf("o150")).toBe(150);
		for (const bad of ["", "150", "o", "o-1", "o1.5", "o12345678", "x1"]) {
			expect(() => offsetOf(bad), bad).toThrow();
		}
	});
});

describe("protection_summary", () => {
	type Setting = { setting: string; state: string; differsFromAdvice: boolean; why?: string };
	type Zone = { name: string; readAt: string | null; settings: Setting[] };
	const zones = async (args: Record<string, unknown> = {}) => {
		const result = await call("protection_summary", { workspace: "acme", ...args });
		return (result.structuredContent as { zones: Zone[] }).zones;
	};
	const states = (zone: Zone | undefined) =>
		Object.fromEntries(zone?.settings.map((one) => [one.setting, one.state]) ?? []);

	it("tells each zone's settings, when they were read and what differs from the advice", async () => {
		await connect("member");
		const [zone] = await zones();
		expect(zone).toMatchObject({
			name: "example.com",
			readAt: "2026-11-13T07:00:00.000Z",
			differsFromAdvice: ["managed_rules", "bot_fight_mode"],
		});
		expect(states(zone)).toEqual({
			managed_rules: "off",
			custom_rules: "on",
			rate_limiting_rules: "none",
			bot_fight_mode: "off",
			under_attack_mode: "off",
		});
	});

	it("says unknown for what Guard does not know, never off", async () => {
		const [, partly, unread] = await zones();
		const unknown = {
			managed_rules: "unknown",
			custom_rules: "unknown",
			rate_limiting_rules: "unknown",
			bot_fight_mode: "unknown",
			under_attack_mode: "unknown",
		};
		expect(states(partly)).toEqual(unknown);
		expect(partly).toMatchObject({ differsFromAdvice: [] });
		expect(partly?.settings.every((one) => one.why)).toBe(true);
		expect(states(unread)).toEqual(unknown);
		expect(unread).toMatchObject({ readAt: null, differsFromAdvice: [] });
	});

	it("narrows to one zone", async () => {
		expect((await zones({ zone: "EXAMPLE.org" })).map((zone) => zone.name)).toEqual([
			"example.org",
		]);
		const missing = await call("protection_summary", { workspace: "acme", zone: "nope.example" });
		expect(missing.structuredContent).toMatchObject({ error: { code: "not_found" } });
	});

	it("answers not found for a workspace that is not the person's", async () => {
		const result = await call("protection_summary", { workspace: "other" });
		expect(result.structuredContent).toMatchObject({ error: { code: "not_found" } });
	});
});
