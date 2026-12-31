/**
 * Stands in for Cloudflare's API, GitHub's, OSV and Gateweave Track's MCP server (`fake-track.ts`),
 * with answers shaped as the real ones are (the
 * shapes `packages/scan` is tested against), so that the Worker's tests never reach the internet.
 * State is plain data a test changes between scans: an insight appears, a package is fixed, a token
 * is revoked.
 */

import { createHash } from "node:crypto";
import { compareVersions, parseVersion } from "@gateweave/guard-scan";
import { startFakeTrack } from "./fake-track";

export const ACCOUNT_ID = "023e105f4ecef8ad9ca31a8372d0c353";
export const OTHER_ACCOUNT_ID = "5fb0a1a1b2c3d4e5f60718293a4b5c6d";

export interface FakeInsight {
	id: string;
	issue_class: string;
	subject: string;
	severity?: string;
	status?: "active" | "resolved";
	dismissed?: boolean;
	resolve_text?: string;
}

/** What a zone's security features did on one UTC day, as Cloudflare's analytics groups it. */
export interface FakeDay {
	visits?: number;
	/** Server errors by status, on `host` or else the zone's own name. */
	errors?: { edgeResponseStatus: number; host?: string; count: number }[];
	actions: { action: string; source: string; count: number }[];
	countries?: { name: string; action: string; count: number }[];
	hosts?: { name: string; action: string; count: number }[];
}

/** One sampled firewall event, with the fields Guard asks for and no others. */
export interface FakeEvent {
	ruleId: string;
	description: string;
	source: string;
	action: string;
	sampleInterval: number;
	/** `2026-11-13T10:00:00Z`. */
	datetime: string;
}

/** A rule of a zone's WAF as Cloudflare lists it, expression and all. */
export interface FakeRule {
	id: string;
	action: string;
	description?: string;
	enabled?: boolean;
	expression?: string;
	last_updated?: string;
	action_parameters?: Record<string, unknown>;
}

/** The parts of a zone's protection Guard reads, each of which may be refused alone. */
export type ProtectionPart = "custom" | "managed" | "rateLimit" | "bot" | "level";

export interface FakeZone {
	id: string;
	name: string;
	status: string;
	plan: string;
	/** Whether the token has Analytics › Read on this zone. */
	analytics: boolean;
	errorAnalytics?: boolean;
	/** `YYYY-MM-DD` to what happened. A day left out had nothing acted on. */
	days: Record<string, FakeDay>;
	events: FakeEvent[];
	eventsEnabled: boolean;
	maxPageSize: number;
	/** The entrypoint of each WAF phase. A phase left out answers 404, as a zone with no rules does. */
	custom?: FakeRule[];
	managed?: FakeRule[];
	rateLimit?: FakeRule[];
	/** The zone's rulesets, which name the managed ones. */
	rulesets: { id: string; name: string }[];
	botFightMode: boolean;
	securityLevel: string;
	/** Whether the token has Zone WAF, Bot Management and Zone Settings: Read on this zone. */
	permissions: { waf: boolean; bots: boolean; settings: boolean };
	/** An HTTP status to answer a part with instead, such as 500. */
	protectionStatus: Partial<Record<ProtectionPart, number>>;
	/** The zone's DNSSEC state, or undefined when the token may not read it (403, no DNS › Read). */
	dnssec?: { status: string; modified_on: string | null };
	/** An HTTP status to answer the DNSSEC read with instead, such as 503. */
	dnssecStatus?: number;
	/** The names of the zone's DNS records, or undefined when the token may not read them (403). */
	records?: string[];
}

interface FakeAccount {
	token: string;
	insights: FakeInsight[];
	zones: FakeZone[];
	/** An answer to give instead of the insights, such as 500. */
	status?: number;
	/** An answer to give instead of the zone list, such as 500. */
	zonesStatus?: number;
	/** Fields to put in the zone list's `result_info` instead of the true ones, as a broken answer. */
	zonesInfo?: Record<string, unknown>;
	errorsStatus?: number;
	/** Answer GraphQL with Cloudflare's `budget` error, as an account over its limit does. */
	budget?: boolean;
	/** Cloudflare's on-demand scans of the account. */
	insightScans: FakeInsightScans;
	/**
	 * The account's API tokens, as Cloudflare lists them, or null when the token may not list
	 * them (403), as a token without the optional permission may not.
	 */
	apiTokens: Record<string, unknown>[] | null;
	/** The audit log's entries; absent, the token lacks Audit Logs › Read. */
	auditLog?: Record<string, unknown>[];
	/** Every query of the audit log that was made. */
	auditQueries?: URLSearchParams[];
	/** An HTTP status to answer the token list with instead, such as 503. */
	apiTokensStatus?: number;
	/** When set, every page of the token list answers with this page, as a list that repeats. */
	apiTokensRepeatPage?: number;
}

export interface FakeInsightScans {
	/** Whether the token may start one; false answers the POST with 403. */
	mayStart: boolean;
	/** Whether the token may list them; false answers the GET with 403. */
	mayList: boolean;
	/** Scans started in the last 24 hours, Cloudflare's own and the dashboard's alike. */
	used: number;
	/** Newest first, as Cloudflare lists them. */
	scans: { scan_id: string; started_at: string; status: "in_progress" | "completed" }[];
	/** The status a scan Guard starts is listed with: Cloudflare's finish at once here. */
	startsAs: "in_progress" | "completed";
	/** Every POST that reached the stand-in. */
	starts: number;
	/** An HTTP status to answer a start with instead, such as 500. */
	startStatus?: number;
}

/** A GraphQL request that reached the stand-in. */
export interface SeenQuery {
	query: string;
	variables: Record<string, unknown>;
	rateLimitType: string | null;
}

interface FakeRepository {
	id: number;
	token: string;
	branch: string;
	/** Whether the token may read contents, or only the repository itself. */
	contents: boolean;
	/** path to text */
	lockfiles: Record<string, string>;
	credentialImpact?: string;
	status?: number;
}

export interface FakeAdvisory {
	id: string;
	packageName: string;
	severity: "CRITICAL" | "HIGH" | "MODERATE" | "LOW";
	summary: string;
	fixed: string;
}

export interface Seen {
	method: string;
	host: string;
	path: string;
	authorization: string | null;
}

const COMMIT = "c".repeat(40);

/** An npm lockfile (version 3) that installs these packages. */
export function npmLock(packages: Record<string, string>): string {
	return JSON.stringify({
		name: "app",
		lockfileVersion: 3,
		packages: {
			"": { name: "app" },
			...Object.fromEntries(
				Object.entries(packages).map(([name, version]) => [
					`node_modules/${name}`,
					{ version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz` },
				]),
			),
		},
	});
}

/** A Bun lockfile that installs these packages, with the trailing commas Bun writes. */
export function bunLock(packages: Record<string, string>): string {
	const entries = Object.entries(packages).map(
		([name, version]) => `    "${name}": ["${name}@${version}", "", {}, "sha512-a=="],\n`,
	);
	return `{\n  "lockfileVersion": 3,\n  "packages": {\n${entries.join("\n")}  }\n}\n`;
}

const blobSha = (path: string) => Buffer.from(path).toString("hex").padEnd(40, "0").slice(0, 40);

export function startUpstreams() {
	const accounts = new Map<string, FakeAccount>();
	const repositories = new Map<string, FakeRepository>();
	const advisories = new Map<string, FakeAdvisory>();
	const seen: Seen[] = [];
	const queries: SeenQuery[] = [];
	/** Each DNS record name asked for, as `<zone id> <name>`. */
	const recordLookups: string[] = [];
	/** The names public DNS knows, or null when the resolver is down. */
	const publicDns: { names: string[] | null } = { names: null };
	/** Set to make OSV fail, as when it is down. */
	const osv = { down: false };
	/** While set, Cloudflare answers only once it is done, as a slow account does. */
	const hold: { until: Promise<void> | null } = { until: null };

	/** GraphQL, as Cloudflare answers it: HTTP 200 with errors beside the data. */
	async function graphql(request: Request, account: FakeAccount | undefined): Promise<Response> {
		const body = (await request.json()) as { query: string; variables: Record<string, unknown> };
		queries.push({
			query: body.query,
			variables: body.variables,
			rateLimitType: request.headers.get("x-rate-limit-type"),
		});
		if (!account || request.headers.get("authorization") !== `Bearer ${account.token}`) {
			return Response.json({ success: false }, { status: 403 });
		}
		if (account.budget) {
			return Response.json({
				data: null,
				errors: [{ message: "Zone has exceeded its rate limit", extensions: { code: "budget" } }],
			});
		}
		const { variables } = body;
		if (Array.isArray(variables.zones)) {
			const errors = body.query.includes("edgeResponseStatus");
			if (errors && account.errorsStatus)
				return Response.json({}, { status: account.errorsStatus });
			const readable = (zone: FakeZone) =>
				errors ? (zone.errorAnalytics ?? zone.analytics) : zone.analytics;
			const tags = variables.zones as string[];
			if (tags.length > 10) {
				return Response.json({ data: null, errors: [{ message: "too many zones requested" }] });
			}
			const since = String(variables.since).slice(0, 10);
			const until = String(variables.until).slice(0, 10);
			const refused = tags.filter(
				(tag) => !account.zones.some((zone) => zone.id === tag && readable(zone)),
			);
			const zones = tags.flatMap<Record<string, unknown>>((tag) => {
				const zone = account.zones.find((one) => one.id === tag && readable(one));
				if (!zone) return [];
				const groups = (pick: (day: FakeDay) => Record<string, unknown>[]) =>
					Object.entries(zone.days)
						.filter(([date]) => date >= since && date < until)
						.flatMap(([date, day]) =>
							pick(day).map(({ count, ...dimensions }) => ({
								count,
								dimensions: { date, ...dimensions },
							})),
						);
				if (errors)
					return [
						{
							zoneTag: tag,
							visits: groups((day) => (day.visits === undefined ? [] : [{ count: day.visits }])),
							errors: groups((day) =>
								(day.errors ?? []).map(({ host, ...row }) => ({
									...row,
									clientRequestHTTPHost: host ?? zone.name,
								})),
							),
						},
					];
				return [
					{
						zoneTag: tag,
						byAction: groups((day) =>
							day.actions.map((row) => ({
								securityAction: row.action,
								securitySource: row.source,
								count: row.count,
							})),
						),
						byCountry: groups((day) =>
							(day.countries ?? []).map((row) => ({
								securityAction: row.action,
								clientCountryName: row.name,
								count: row.count,
							})),
						),
						byHost: groups((day) =>
							(day.hosts ?? []).map((row) => ({
								securityAction: row.action,
								clientRequestHTTPHost: row.name,
								count: row.count,
							})),
						),
					},
				];
			});
			return Response.json({
				data: { viewer: { accounts: [{ zones }] } },
				errors:
					refused.length > 0
						? [{ message: `zones [${refused.join(", ")}] are not authorized` }]
						: null,
			});
		}
		const zone = account.zones.find((one) => one.id === variables.zone);
		if (!zone?.analytics) {
			return Response.json({
				data: null,
				errors: [
					{
						message:
							"Actor does not have permission 'com.cloudflare.api.account.zone.analytics.read'",
					},
				],
			});
		}
		if (body.query.includes("settings {")) {
			return Response.json({
				data: {
					viewer: {
						zones: [
							{
								settings: {
									firewallEventsAdaptive: {
										enabled: zone.eventsEnabled,
										maxPageSize: zone.maxPageSize,
									},
								},
							},
						],
					},
				},
			});
		}
		const since = String(variables.since);
		const until = String(variables.until);
		const inclusive = body.query.includes("datetime_leq");
		const rows = zone.events
			.filter(
				(event) =>
					event.datetime >= since && (inclusive ? event.datetime <= until : event.datetime < until),
			)
			.sort((a, b) => (a.datetime < b.datetime ? 1 : a.datetime > b.datetime ? -1 : 0))
			.slice(0, Number(variables.limit));
		return Response.json({ data: { viewer: { zones: [{ firewallEventsAdaptive: rows }] } } });
	}

	function zonesList(request: Request, account: FakeAccount): Response {
		if (request.headers.get("authorization") !== `Bearer ${account.token}`) {
			return Response.json({ success: false }, { status: 403 });
		}
		if (account.zonesStatus) return new Response(null, { status: account.zonesStatus });
		const url = new URL(request.url);
		const page = Number(url.searchParams.get("page") ?? 1);
		const perPage = Number(url.searchParams.get("per_page") ?? 20);
		const result = account.zones.slice((page - 1) * perPage, page * perPage);
		return Response.json({
			success: true,
			result: result.map((zone) => ({
				id: zone.id,
				name: zone.name,
				status: zone.status,
				plan: { name: zone.plan },
			})),
			result_info: {
				page,
				per_page: perPage,
				count: result.length,
				total_count: account.zones.length,
				total_pages: Math.max(1, Math.ceil(account.zones.length / perPage)),
				...account.zonesInfo,
			},
		});
	}

	/** A zone's protection, REST: entrypoints, rulesets, bot management and the security level. */
	function zoneRest(request: Request, zoneId: string, rest: string): Response {
		const account = [...accounts.values()].find((one) =>
			one.zones.some((zone) => zone.id === zoneId),
		);
		const zone = account?.zones.find((one) => one.id === zoneId);
		if (!account || !zone || request.headers.get("authorization") !== `Bearer ${account.token}`) {
			return Response.json({ success: false }, { status: 403 });
		}
		const reply = (part: ProtectionPart, allowed: boolean, answer: () => Response): Response => {
			const status = zone.protectionStatus[part];
			if (status) return new Response(null, { status });
			if (!allowed) return Response.json({ success: false }, { status: 403 });
			return answer();
		};
		const entrypoint = (part: ProtectionPart, rules: FakeRule[] | undefined) =>
			reply(part, zone.permissions.waf, () =>
				rules
					? Response.json({ success: true, result: { id: "set", rules } })
					: Response.json({ success: false }, { status: 404 }),
			);
		switch (rest) {
			case "rulesets/phases/http_request_firewall_custom/entrypoint":
				return entrypoint("custom", zone.custom);
			case "rulesets/phases/http_request_firewall_managed/entrypoint":
				return entrypoint("managed", zone.managed);
			case "rulesets/phases/http_ratelimit/entrypoint":
				return entrypoint("rateLimit", zone.rateLimit);
			case "rulesets":
				return zone.permissions.waf
					? Response.json({ success: true, result: zone.rulesets })
					: Response.json({ success: false }, { status: 403 });
			case "bot_management":
				return reply("bot", zone.permissions.bots, () =>
					Response.json({
						success: true,
						result: { fight_mode: zone.botFightMode, enable_js: true },
					}),
				);
			case "settings/security_level":
				return reply("level", zone.permissions.settings, () =>
					Response.json({
						success: true,
						result: { id: "security_level", value: zone.securityLevel },
					}),
				);
			case "dns_records": {
				if (!zone.records) return Response.json({ success: false }, { status: 403 });
				const name = new URL(request.url).searchParams.get("name");
				recordLookups.push(`${zone.id} ${name}`);
				const result = zone.records
					.filter((one) => one === name)
					.map((one) => ({ id: "r", name: one, type: "A", content: "192.0.2.1" }));
				return Response.json({ success: true, result });
			}
			case "dnssec":
				if (zone.dnssecStatus) return new Response(null, { status: zone.dnssecStatus });
				return zone.dnssec
					? Response.json({ success: true, result: { ...zone.dnssec, digest: "48E9", ds: "DS" } })
					: Response.json({ success: false }, { status: 403 });
			default:
				return Response.json({ success: false }, { status: 404 });
		}
	}

	async function cloudflare(request: Request, path: string): Promise<Response> {
		await hold.until;
		const zonePath = /^\/client\/v4\/zones\/([0-9a-f]{32})\/(.+)$/.exec(path);
		if (zonePath?.[1] && zonePath[2]) return zoneRest(request, zonePath[1], zonePath[2]);
		if (path === "/client/v4/graphql") {
			// The nested query names the account; the single-zone ones name a zone of it.
			const probe = (await request.clone().json()) as { variables: Record<string, unknown> };
			const byAccount = accounts.get(String(probe.variables.account));
			const byZone = [...accounts.values()].find((one) =>
				one.zones.some((zone) => zone.id === probe.variables.zone),
			);
			return graphql(request, byAccount ?? byZone);
		}
		if (path === "/client/v4/zones") {
			const account = accounts.get(new URL(request.url).searchParams.get("account.id") ?? "");
			return account
				? zonesList(request, account)
				: Response.json({ success: false }, { status: 403 });
		}
		const tokensPath = /^\/client\/v4\/accounts\/([0-9a-f]{32})\/tokens$/.exec(path);
		if (tokensPath?.[1]) return apiTokens(request, accounts.get(tokensPath[1]));
		const auditPath = /^\/client\/v4\/accounts\/([0-9a-f]{32})\/logs\/audit$/.exec(path);
		if (auditPath?.[1]) return auditLog(request, accounts.get(auditPath[1]));
		const scansPath =
			/^\/client\/v4\/accounts\/([0-9a-f]{32})\/security-center\/insights\/scans$/.exec(path);
		if (scansPath?.[1]) return insightScans(request, accounts.get(scansPath[1]));
		const match = /^\/client\/v4\/accounts\/([0-9a-f]{32})\/security-center\/insights$/.exec(path);
		const account = match?.[1] ? accounts.get(match[1]) : undefined;
		if (!account) return Response.json({ success: false }, { status: 403 });
		if (request.headers.get("authorization") !== `Bearer ${account.token}`) {
			return Response.json({ success: false }, { status: 403 });
		}
		if (account.status) return new Response(null, { status: account.status });
		return Response.json({
			success: true,
			result: {
				count: account.insights.length,
				issues: account.insights.map((insight) => ({
					issue_type: "insecure_configuration",
					severity: "Moderate",
					status: "active",
					dismissed: false,
					resolve_link: "/:account_id/:zone_name/ssl-tls",
					source: "cloudflare",
					...insight,
				})),
			},
		});
	}

	/** The account's API tokens, one page of 50 at a time, as Cloudflare lists them. */
	function apiTokens(request: Request, account: FakeAccount | undefined): Response {
		if (!account || request.headers.get("authorization") !== `Bearer ${account.token}`) {
			return Response.json({ success: false }, { status: 403 });
		}
		if (account.apiTokensStatus) return new Response(null, { status: account.apiTokensStatus });
		if (account.apiTokens === null) {
			return Response.json({ success: false, errors: [{ code: 9109 }] }, { status: 403 });
		}
		const url = new URL(request.url);
		const page = account.apiTokensRepeatPage ?? Number(url.searchParams.get("page") ?? "1");
		const perPage = Number(url.searchParams.get("per_page") ?? "20");
		const result = account.apiTokens.slice((page - 1) * perPage, page * perPage);
		return Response.json({
			success: true,
			result,
			// As the API documents it: the count of the whole list, not of pages.
			result_info: {
				page,
				per_page: perPage,
				count: result.length,
				total_count: account.apiTokens.length,
			},
		});
	}

	/** Cloudflare's on-demand scans: start one (POST), or list them with the quota (GET). */
	/** Answers as the audit log does, with the cursor a position in what matches. */
	function auditLog(request: Request, account: FakeAccount | undefined): Response {
		if (!account || request.headers.get("authorization") !== `Bearer ${account.token}`) {
			return Response.json({ success: false }, { status: 403 });
		}
		if (!account.auditLog) return Response.json({ success: false }, { status: 403 });
		const query = new URL(request.url).searchParams;
		account.auditQueries = [...(account.auditQueries ?? []), query];
		const time = (entry: Record<string, unknown>) =>
			Date.parse((entry.action as { time: string }).time);
		const matching = account.auditLog
			.filter(
				(entry) =>
					time(entry) >= Date.parse(query.get("since") ?? "") &&
					time(entry) <= Date.parse(query.get("before") ?? ""),
			)
			.sort((a, b) => time(a) - time(b));
		const from = Number(query.get("cursor") ?? "0");
		const limit = Number(query.get("limit"));
		return Response.json({
			success: true,
			result: matching.slice(from, from + limit),
			result_info: from + limit < matching.length ? { cursor: String(from + limit) } : {},
		});
	}

	function insightScans(request: Request, account: FakeAccount | undefined): Response {
		const refuse = (status: number) =>
			Response.json(
				{
					success: false,
					errors: [{ code: 10000, message: "refused" }],
					messages: [],
					result: null,
				},
				{ status },
			);
		if (!account || request.headers.get("authorization") !== `Bearer ${account.token}`) {
			return refuse(403);
		}
		const scans = account.insightScans;
		if (request.method === "POST") {
			scans.starts++;
			if (scans.startStatus) return refuse(scans.startStatus);
			if (!scans.mayStart) return refuse(403);
			if (scans.used >= 5) return refuse(429);
			const scanId = crypto.randomUUID();
			scans.used++;
			scans.scans.unshift({
				scan_id: scanId,
				started_at: new Date().toISOString(),
				status: scans.startsAs,
			});
			scans.scans.splice(5);
			return Response.json({
				success: true,
				errors: [],
				messages: [],
				result: { scan_id: scanId },
			});
		}
		if (!scans.mayList) return refuse(403);
		const answer = Response.json({
			success: true,
			errors: [],
			messages: [],
			result: { quota: { used: scans.used, available: 5 - scans.used }, scans: scans.scans },
		});
		// A running scan finishes between two looks, so a wait for it needs no real time.
		scans.scans = scans.scans.map((scan) => ({ ...scan, status: "completed" }));
		return answer;
	}

	function github(request: Request, path: string): Response {
		const numeric = /^\/repositories\/([0-9]+)(\/.*)?$/.exec(path);
		if (numeric) {
			const found = Array.from(repositories).find(([, repo]) => repo.id === Number(numeric[1]));
			if (!found) return new Response(null, { status: 404 });
			const [key, repo] = found;
			if (request.headers.get("authorization") !== `Bearer ${repo.token}`)
				return new Response(null, { status: 401 });
			if (repo.status) return new Response(null, { status: repo.status });
			const rest = numeric[2] ?? "";
			const [owner, name] = key.split("/");
			if (!rest)
				return Response.json({
					id: repo.id,
					owner: { login: owner },
					name,
					default_branch: repo.branch,
					private: true,
					archived: false,
					visibility: "private",
				});
			if (!repo.contents) return new Response(null, { status: 403 });
			const raw = repo.credentialImpact;
			const hash = (value: string) => createHash("sha1").update(value).digest("hex");
			const commit = hash(`commit:${raw ?? ""}`);
			const sha = hash(raw ?? "");
			if (rest === `/git/ref/heads/${repo.branch}`)
				return Response.json({
					ref: `refs/heads/${repo.branch}`,
					object: { sha: commit, type: "commit" },
				});
			if (rest === `/git/trees/${commit}`)
				return Response.json({
					truncated: false,
					tree:
						raw === undefined
							? []
							: [
									{
										path: "security/credential-impact.json",
										mode: "100644",
										type: "blob",
										sha,
										size: Buffer.byteLength(raw),
									},
								],
				});
			if (raw !== undefined && rest === `/git/blobs/${sha}`) return new Response(raw);
			return new Response(null, { status: 404 });
		}
		const match = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
		const repository = match
			? repositories.get(`${match[1]}/${match[2]}`.toLowerCase())
			: undefined;
		if (!match || !repository) return new Response(null, { status: 404 });
		if (request.headers.get("authorization") !== `Bearer ${repository.token}`) {
			return new Response(null, { status: 401 });
		}
		if (repository.status) return new Response(null, { status: repository.status });
		const rest = match[3] ?? "";
		if (rest === "") {
			return Response.json({
				id: repository.id,
				name: match[2],
				owner: { login: match[1] },
				default_branch: repository.branch,
				private: true,
			});
		}
		if (!repository.contents) return new Response(null, { status: 403 });
		if (rest === `/git/ref/heads/${repository.branch}`) {
			return Response.json({ object: { sha: COMMIT } });
		}
		if (rest.startsWith(`/git/trees/${COMMIT}`)) {
			return Response.json({
				truncated: false,
				tree: Object.entries(repository.lockfiles).map(([lockfile, text]) => ({
					path: lockfile,
					type: "blob",
					sha: blobSha(lockfile),
					size: text.length,
				})),
			});
		}
		const blob = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest)?.[1];
		const lockfile = Object.keys(repository.lockfiles).find((one) => blobSha(one) === blob);
		if (lockfile) return new Response(repository.lockfiles[lockfile]);
		return new Response(null, { status: 404 });
	}

	async function osvAnswer(request: Request, path: string): Promise<Response> {
		if (osv.down) return new Response(null, { status: 503 });
		if (path === "/v1/querybatch") {
			const { queries } = (await request.json()) as {
				queries: { package: { name: string }; version?: string }[];
			};
			return Response.json({
				results: queries.map((query) => {
					const found = [...advisories.values()].filter((advisory) => {
						if (advisory.packageName !== query.package.name) return false;
						// The real OSV answers only the advisories whose ranges hold the version asked
						// about; matching the name alone would call a fixed version vulnerable.
						const version = parseVersion(query.version ?? "");
						const fixed = parseVersion(advisory.fixed);
						if (version === null || fixed === null) return true;
						return compareVersions(version, fixed) < 0;
					});
					return found.length > 0
						? { vulns: found.map((advisory) => ({ id: advisory.id, modified: "m" })) }
						: {};
				}),
			});
		}
		const advisory = advisories.get(decodeURIComponent(path.slice("/v1/vulns/".length)));
		if (!advisory) return new Response(null, { status: 404 });
		return Response.json({
			id: advisory.id,
			modified: "2026-10-01T00:00:00Z",
			summary: advisory.summary,
			database_specific: { severity: advisory.severity },
			affected: [
				{
					package: { ecosystem: "npm", name: advisory.packageName },
					ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: advisory.fixed }] }],
				},
			],
		});
	}

	const handlers = {
		"cloudflare.test": cloudflare,
		"github.test": github,
		"osv.test": osvAnswer,
		"dns.test": dnsAnswer,
	};

	/** A public resolver's JSON answer: 0 with an address, or 3 for a name nobody made. */
	function dnsAnswer(request: Request): Response {
		const { names } = publicDns;
		if (!names) return new Response(null, { status: 503 });
		const name = new URL(request.url).searchParams.get("name") ?? "";
		return Response.json(
			names.includes(name)
				? { Status: 0, Answer: [{ name, type: 1, TTL: 60, data: "192.0.2.1" }] }
				: { Status: 3 },
		);
	}

	const track = startFakeTrack();
	// Track's calls are kept apart from `seen`, which tests of scans expect to hold Cloudflare's,
	// GitHub's and OSV's alone.
	const hosts: Record<string, (request: Request) => Response | Promise<Response>> = {
		[track.host]: track.handler,
	};
	for (const [host, handler] of Object.entries(handlers)) {
		hosts[host] = (request) => {
			const path = new URL(request.url).pathname;
			seen.push({
				method: request.method,
				host,
				path,
				authorization: request.headers.get("authorization"),
			});
			return handler(request, path);
		};
	}

	return {
		accounts,
		repositories,
		advisories,
		osv,
		hold,
		/** Gateweave Track's MCP server. */
		track,
		/** Every request that reached a stand-in, oldest first. */
		seen,
		/** The GraphQL queries among them, with their variables. */
		queries,
		recordLookups,
		publicDns,
		hosts,
		/** The Worker's settings that point it here. */
		settings: {
			CLOUDFLARE_API_URL: "https://cloudflare.test/client/v4",
			GITHUB_API_URL: "https://github.test",
			OSV_API_URL: "https://osv.test/v1",
			DNS_QUERY_URL: "https://dns.test/dns-query",
		},
		/** A Cloudflare account that accepts this token. */
		addAccount(accountId: string, token: string, insights: FakeInsight[] = []) {
			accounts.set(accountId, {
				token,
				insights,
				zones: [],
				apiTokens: null,
				insightScans: {
					mayStart: true,
					mayList: true,
					used: 0,
					scans: [],
					startsAs: "completed",
					starts: 0,
				},
			});
			return accounts.get(accountId) as FakeAccount;
		},
		/** A zone of an account, which a test fills with days and events. */
		addZone(accountId: string, name: string, fields: Partial<FakeZone> = {}) {
			const account = accounts.get(accountId);
			if (!account) throw new Error("add the account first");
			const zone: FakeZone = {
				id: crypto.randomUUID().replaceAll("-", ""),
				name,
				status: "active",
				plan: "Free Website",
				analytics: true,
				days: {},
				events: [],
				eventsEnabled: true,
				maxPageSize: 10_000,
				rulesets: [],
				botFightMode: true,
				securityLevel: "medium",
				permissions: { waf: true, bots: true, settings: true },
				protectionStatus: {},
				...fields,
			};
			account.zones.push(zone);
			return zone;
		},
		/** A repository, as `owner/name`, that accepts this token. */
		addRepository(name: string, token: string, id: number, lockfiles: Record<string, string> = {}) {
			repositories.set(name.toLowerCase(), {
				id,
				token,
				branch: "main",
				contents: true,
				lockfiles,
			});
			return repositories.get(name.toLowerCase()) as FakeRepository;
		},
		addAdvisory(advisory: FakeAdvisory) {
			advisories.set(advisory.id, advisory);
		},
	};
}

export type Upstreams = ReturnType<typeof startUpstreams>;
