import {
	type FetchOptions,
	type Insight,
	listInsights,
	parseRepositoryName,
	scanRepository,
	UpstreamError,
	type UpstreamFailure,
} from "@gateweave/guard-scan";
import type { CloudflareScanView } from "../../lib/connection-schemas";
import type { Database } from "../db";
import { KEPT_SCANS, type TrackState } from "../db/connections-schema";
import { FLAP_QUIET_MS, raisedAtFor } from "../notifications/rules";
import { isSealer, sealerFor } from "../secrets";
import type { SecretsKeySettings } from "../secrets-key";
import { reportAfterChange } from "../track/report";
import { readConnectionTokens, type TokensRead } from "./account-tokens";
import { type ChangesRead, readConnectionChanges } from "./changes";
import { CLOUDFLARE_SCAN_WAIT, cloudflareScanFirst } from "./cloudflare-scan";
import { type DnssecRead, readConnectionDnssec } from "./dnssec";
import {
	dependencyFindings,
	insightFindings,
	type LockfilesOutcome,
	movedFrom,
	type PresentFinding,
} from "./findings";
import { type ProtectionRead, readConnectionProtection, unstoredProtection } from "./protection";
import { countingQueries } from "./query-count";
import {
	afterCheck,
	askSites,
	CHECKED_KINDS,
	type HostQuestion,
	hostInZones,
	inZones,
	isChecked,
	LEFT_ZONE_NOTE,
	MAX_CHECKED_HOSTS,
	type SiteRecord,
	type SiteState,
} from "./settings-check";
import { tokenPlace } from "./tokens";
import { readConnectionTraffic, type TrafficRead, unstored } from "./traffic";

/** What a scan needs of the Worker's settings. */
export interface ScanSettings extends SecretsKeySettings {
	/** Where Cloudflare, GitHub and OSV are reached when it is not at their own hosts. */
	CLOUDFLARE_API_URL?: string | undefined;
	GITHUB_API_URL?: string | undefined;
	OSV_API_URL?: string | undefined;
	/** The same for the public DNS resolver. */
	DNS_QUERY_URL?: string | undefined;
}

export interface ScanDeps {
	db: Database;
	settings: ScanSettings;
}

export type ScanOutcome = "ok" | UpstreamFailure | "unreadable" | typeof ZONES_UNSEEN;

/** What a scan did, as the page that asked for it shows it. */
export interface ScanResult {
	outcome: ScanOutcome;
	found: number;
	added: number;
	resolved: number;
	/** Cloudflare's own scan, when this scan asked for one first. */
	cloudflareScan?: CloudflareScanView;
}

/**
 * What came of asking for a scan. `held` is a connection nothing was read from: another scan has
 * it, it is gone, or it is not due for the hourly run. `unrecorded` is a scan that ran and whose
 * result could not be written, which is not the same thing to whoever asked.
 */
export type ScanRun =
	{ state: "recorded"; result: ScanResult } | { state: "held" } | { state: "unrecorded" };

/**
 * What a connection's `last_scan_outcome` says after a scan that could not be written. No row of
 * `scan` has it: the row is part of what was not written.
 */
export const UNRECORDED = "unrecorded";

/**
 * A scan that worked, where Cloudflare named nothing about the account's zones though findings about
 * them are open. That is how it answers a token without the zone permission, so those findings stay
 * open and the connection says so. The row of `scan` has `ok`: what was read was recorded.
 */
export const ZONES_UNSEEN = "zones_unseen";

const HOUR = 60 * 60 * 1000;
/** A connection is scanned this often. */
export const SCAN_EVERY_MS = 24 * HOUR;
/** After a failure that passes with time, such as a spent rate limit, the next try comes sooner. */
export const RETRY_AFTER_FAILURE_MS = HOUR;
/**
 * A scan is written down as due a full interval after the one before it ended, a minute or so past
 * the hour. The hourly run takes what is due within this long as well: without it the run on the
 * hour comes too early, and a daily scan moves back by an hour every day.
 */
export const DUE_SOON_MS = 10 * 60 * 1000;
/** A scan that has not finished in this long is taken to have died, and may be started again. */
export const SCAN_LEASE_MS = 10 * 60 * 1000;
/**
 * How many connections one run of the hourly trigger scans at most, and for how long it starts new
 * ones. The ceiling keeps a run inside what one invocation may ask of outside services.
 */
export const SCANS_PER_RUN = 40;
export const SCAN_BUDGET_MS = 5 * 60 * 1000;
/**
 * No new scan starts once a run has asked D1 this often. An invocation has 1,000 queries, and the
 * reports, alerts, summaries and webhooks of the same run need their share after the scans. Forty
 * small connections fit; larger ones are fewer to a run.
 */
export const SCAN_QUERY_BUDGET = 700;
/** Findings written by one statement, which D1 binds as one JSON value. */
const FINDINGS_PER_STATEMENT = 100;
const IDS_PER_STATEMENT = 500;

function fetchOptions(settings: ScanSettings): FetchOptions {
	return {
		apiUrls: {
			...(settings.CLOUDFLARE_API_URL ? { cloudflare: settings.CLOUDFLARE_API_URL } : {}),
			...(settings.GITHUB_API_URL ? { github: settings.GITHUB_API_URL } : {}),
			...(settings.OSV_API_URL ? { osv: settings.OSV_API_URL } : {}),
			...(settings.DNS_QUERY_URL ? { dns: settings.DNS_QUERY_URL } : {}),
		},
	};
}

/** Options for a call to an upstream, from the Worker's settings. */
export const upstreamOptions = fetchOptions;

interface Claimed {
	id: string;
	organization_id: string;
	kind: "cloudflare" | "github";
	target: string;
	token_sealed: string;
}

/**
 * Takes a connection to scan it, or says someone else has. A conditional UPDATE does it, so that
 * two isolates asking at once cannot both win: it sets `scan_started_at`, which a scan that
 * finishes (or one that dies, after `SCAN_LEASE_MS`) lets go of. The hourly run takes only what is
 * due; "Scan now" takes a connection whenever nobody is scanning it.
 */
async function claim(db: Database, id: string, now: number, onlyDue: boolean) {
	return db.$client
		.prepare(
			`UPDATE connection SET scan_started_at = ?1
			WHERE id = ?2
				AND (scan_started_at IS NULL OR scan_started_at < ?3)
				AND (?4 = 0 OR next_scan_at <= ?5)
			RETURNING id, organization_id, kind, target, token_sealed`,
		)
		.bind(now, id, now - SCAN_LEASE_MS, onlyDue ? 1 : 0, now + DUE_SOON_MS)
		.first<Claimed>();
}

/**
 * In the UPDATE of `connection` that ends a batch of what a scan read: `scan_started_at` becomes
 * NULL while the claim is still this scan's. Once it is not (another scan took the connection, or
 * its token was replaced), the statement fails, and the whole batch with it.
 */
const endClaim = (claim: string) =>
	`scan_started_at = json_extract(CASE WHEN scan_started_at = ${claim} THEN 'null' ELSE 'claim lost' END, '$')`;

/**
 * The stores of traffic and protection end no claim. They ask first, and only once the lease is over,
 * the only time another scan can have taken the connection: a statement in every scan would be one
 * connection fewer to the hourly run.
 */
function whileClaimed(
	db: Database,
	connectionId: string,
	claimedAt: number,
	statements: D1PreparedStatement[],
): D1PreparedStatement[] {
	if (Date.now() - claimedAt < SCAN_LEASE_MS) return statements;
	const held = db.$client
		.prepare(
			`SELECT json(CASE WHEN EXISTS (SELECT 1 FROM connection WHERE id = ?1 AND scan_started_at = ?2)
				THEN '1' ELSE 'claim lost' END)`,
		)
		.bind(connectionId, claimedAt);
	return [held, ...statements];
}

interface Seen {
	findings: PresentFinding[];
	unjudged: string[];
	partial: boolean;
	/** Fingerprint prefixes of findings this scan could not judge, which stay as they are. */
	held: string[];
	/** Every insight Cloudflare sent, for a Cloudflare connection. */
	insights?: Insight[];
	/** Findings about zones are held because no insight named a zone (`ZONES_UNSEEN`). */
	zonesUnseen?: boolean;
	/** What the traffic read did, for a Cloudflare connection. */
	traffic: TrafficRead | null;
	/** What the protection read did, for a Cloudflare connection. */
	protection: ProtectionRead | null;
	/** How reading the account's API tokens went, for a Cloudflare connection. */
	tokensOutcome?: TokensRead["outcome"] | null;
	/** How reading its zones' DNSSEC went, for a Cloudflare connection. */
	dnssecOutcome?: DnssecRead["outcome"];
	/** How much of a repository's dependencies could be checked, for a GitHub connection. */
	lockfilesOutcome?: LockfilesOutcome;
	/** Every lockfile in the repository, for a GitHub connection. */
	lockfiles?: string[];
	/** What changed in a Cloudflare account, to be stored; null when it was not tried. */
	changes?: ChangesRead | null;
}

/** Reads what the connection can see, and returns what is wrong there now. */
async function read(
	deps: ScanDeps,
	connection: Claimed,
	token: string,
	now: number,
): Promise<Seen> {
	const options = fetchOptions(deps.settings);
	if (connection.kind === "cloudflare") {
		const insights = await listInsights({ accountId: connection.target, token }, options);
		const findings = await insightFindings(connection.target, insights);
		// The account's own API tokens come next and never fail the rest: without the optional
		// permission to list them, their findings are neither made nor closed.
		const tokens = await readConnectionTokens(connection.target, token, options, now);
		// Traffic comes after Insights and never fails them: a token without Analytics › Read still
		// has its insights scanned, and says what it lacks.
		let traffic: TrafficRead;
		try {
			traffic = await readConnectionTraffic(deps.db, connection, token, options, now);
		} catch (error) {
			console.error(`scan: traffic ${error instanceof Error ? error.name : "failure"}`);
			traffic = unstored(connection);
		}
		// Protection comes after Traffic, on the zones it listed, and never fails the rest: a token
		// without the optional WAF, bot and settings permissions says so, zone by zone.
		let protection: ProtectionRead;
		try {
			protection = await readConnectionProtection(
				deps.db,
				connection,
				token,
				options,
				traffic.zones,
			);
		} catch (error) {
			console.error(`scan: protection ${error instanceof Error ? error.name : "failure"}`);
			protection = unstoredProtection();
		}
		// DNSSEC comes last, on the same zones, and never fails the rest either.
		const dnssec = await readConnectionDnssec(
			connection.target,
			token,
			options,
			traffic.zones,
			now,
		);
		// What changed in the account, with another optional permission. Never fails the rest.
		let changes: ChangesRead | null = null;
		try {
			changes = await readConnectionChanges(deps.db, connection, token, options, now);
		} catch (error) {
			console.error(
				`scan: changes ${error instanceof Error ? error.name : "failure"} connection ${connection.id}`,
			);
			changes = {
				outcome: "unrecorded",
				behind: false,
				statements: [changesNotRecorded(deps.db, connection.id)],
			};
		}
		return {
			changes,
			insights,
			findings: [...findings, ...tokens.findings, ...dnssec.findings],
			unjudged: [],
			partial: false,
			held: [...tokens.held, ...dnssec.held],
			traffic,
			protection,
			tokensOutcome: tokens.outcome,
			dnssecOutcome: dnssec.outcome,
		};
	}
	const name = parseRepositoryName(connection.target);
	if (!name) throw new UpstreamError("github", "not_found", "That is not a repository name");
	const scanned = await dependencyFindings(await scanRepository(name, token, options));
	return { ...scanned, held: [], traffic: null, protection: null };
}

/** The failure to record for something that went wrong. Never carries a message: tokens are near. */
function outcomeOf(error: unknown): UpstreamFailure {
	if (error instanceof UpstreamError) return error.failure;
	// A bug here, not the upstream's doing. Only the kind of error is logged.
	console.error(`scan: unexpected ${error instanceof Error ? error.name : "failure"}`);
	return "invalid_response";
}

/**
 * When to scan a connection again after a scan with this outcome. A traffic read that failed in a
 * way that passes with time brings the next scan forward too: the days it read are stored, so the
 * second try is cheap.
 */
function nextScanAfter(outcome: ScanOutcome, now: number, trafficRetry = false): number {
	return (
		now +
		(outcome === "rate_limited" || outcome === "unavailable" || trafficRetry
			? RETRY_AFTER_FAILURE_MS
			: SCAN_EVERY_MS)
	);
}

interface Known {
	id: string;
	fingerprint: string;
	resolved_at: number | null;
	raised_at: number;
	last_seen_at: number;
	subject: string;
	source: PresentFinding["source"];
	kind: string;
	dismissed_at: number | null;
	dismissed_by: string | null;
	dismiss_reason: string | null;
	track_state: TrackState | null;
	track_issue_key: string | null;
	track_issue_url: string | null;
	track_filed_at: number | null;
	track_filed_by: string | null;
	fix_requested_at: number | null;
	source_key: string | null;
}

/**
 * Scans one connection and records what it found, or why it could not. It is `held` when another
 * scan holds the connection (or the connection is gone, or not due for the hourly run).
 *
 * A scan that fails changes no findings, and says on the connection what failed. A scan that
 * succeeds writes every change in one D1 batch: findings seen are added, updated and reopened,
 * findings no longer seen are resolved, and a finding an admin dismissed stays dismissed.
 *
 * A scan whose batch fails is `unrecorded`. The connection is then told so in one small statement
 * of its own, and waits: an hour the first time, since most failures of D1 pass, and a day once
 * the scan before it went the same way. Left due, such a connection was read every hour for
 * nothing, and came first in every hourly run, ahead of the ones that could be scanned.
 */
export async function runScan(
	deps: ScanDeps,
	connectionId: string,
	{
		onlyDue = false,
		now = Date.now(),
		startCloudflareScan = false,
	}: { onlyDue?: boolean; now?: number; startCloudflareScan?: boolean } = {},
): Promise<ScanRun> {
	const result = await scanConnection(deps, connectionId, onlyDue, now, startCloudflareScan);
	if (result.state === "recorded")
		await reportAfterChange(deps.db, deps.settings, connectionId, now);
	return result;
}

async function scanConnection(
	deps: ScanDeps,
	connectionId: string,
	onlyDue: boolean,
	now: number,
	startCloudflareScan: boolean,
): Promise<ScanRun> {
	const { db } = deps;
	const connection = await claim(db, connectionId, now, onlyDue);
	if (!connection) return { state: "held" };

	let seen: Seen | null = null;
	let failure: ScanOutcome | null = null;
	let cloudflareScan: CloudflareScanView | undefined;
	try {
		const sealer = await sealerFor(deps.settings, connection.organization_id);
		let token: string | null = null;
		if (isSealer(sealer)) {
			try {
				token = await sealer.open(tokenPlace(connection.id), connection.token_sealed);
			} catch {
				token = null;
			}
		}
		if (token === null) failure = "unreadable";
		else {
			// Only "Scan now" asks: the daily scans read the insights as Cloudflare last left them,
			// and never spend the account's on-demand scans.
			if (startCloudflareScan && connection.kind === "cloudflare") {
				cloudflareScan = await cloudflareScanFirst(
					{ accountId: connection.target, token },
					fetchOptions(deps.settings),
					CLOUDFLARE_SCAN_WAIT,
				);
			}
			seen = await withSiteCheck(
				db,
				connection,
				await withUnseenZones(db, connection, await read(deps, connection, token, now)),
				fetchOptions(deps.settings),
			);
		}
	} catch (error) {
		failure = outcomeOf(error);
	}
	// The row's id is enough to find it; a name or a target is the workspace's own business.
	if (failure === "invalid_response" || failure === "unavailable" || failure === "unreadable") {
		console.error(`scan: ${failure} connection ${connection.id}`);
	}

	try {
		if (seen === null) {
			const result = await record(db, connection, now, {
				outcome: failure ?? "invalid_response",
				found: 0,
				added: 0,
				resolved: 0,
			});
			return {
				state: "recorded",
				result: { ...result, ...(cloudflareScan && { cloudflareScan }) },
			};
		}
		const result = await apply(
			db,
			connection,
			await withChanges(
				db,
				connection,
				await withProtection(db, connection, await withTraffic(db, connection, seen, now), now),
			),
			now,
		);
		return { state: "recorded", result: { ...result, ...(cloudflareScan && { cloudflareScan }) } };
	} catch (error) {
		// The connection may have been removed while this scan ran, or D1 failed. Either way
		// nothing was written, since each is one batch.
		console.error(`scan: could not record ${error instanceof Error ? error.name : "failure"}`);
		// If this fails as well, the connection stays taken until the lease runs out and is due
		// after it, as before: there is nowhere left to say so.
		const noted = await db.$client
			.prepare(
				`UPDATE connection SET scan_started_at = NULL, last_scan_at = ?1,
					next_scan_at = ?1 + CASE WHEN last_scan_outcome = ?2 THEN ?3 ELSE ?4 END,
					last_scan_outcome = ?2
				WHERE id = ?5 AND scan_started_at = ?6`,
			)
			.bind(Date.now(), UNRECORDED, SCAN_EVERY_MS, RETRY_AFTER_FAILURE_MS, connection.id, now)
			.run()
			.catch(() => undefined);
		// Nothing noted: the claim is someone else's now, or the connection is gone.
		return { state: noted?.meta.changes === 0 ? "held" : "unrecorded" };
	}
}

const insertScan = (db: Database, connectionId: string, startedAt: number, result: ScanResult) => [
	db.$client
		.prepare(
			`INSERT INTO scan (id, connection_id, started_at, finished_at, outcome, found, new, resolved)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
		)
		.bind(
			crypto.randomUUID(),
			connectionId,
			startedAt,
			Date.now(),
			result.outcome,
			result.found,
			result.added,
			result.resolved,
		),
	db.$client
		.prepare(
			// The newest good scan stays however many failed since: without it the next good one
			// would pass for the first, and what it finds as already told.
			`DELETE FROM scan WHERE connection_id = ?1 AND id NOT IN (
				SELECT id FROM scan WHERE connection_id = ?1 ORDER BY started_at DESC, id DESC LIMIT ?2
			) AND id IS NOT (
				SELECT id FROM scan WHERE connection_id = ?1 AND outcome = 'ok'
				ORDER BY started_at DESC, id DESC LIMIT 1
			)`,
		)
		.bind(connectionId, KEPT_SCANS),
];

/** A scan that failed: no finding changes, the connection says what failed. */
async function record(
	db: Database,
	connection: Claimed,
	startedAt: number,
	result: ScanResult,
): Promise<ScanResult> {
	const finished = Date.now();
	await db.$client.batch([
		db.$client
			.prepare(
				`UPDATE connection SET last_scan_at = ?1, last_scan_outcome = ?2, next_scan_at = ?3,
					${endClaim("?5")} WHERE id = ?4`,
			)
			.bind(
				finished,
				result.outcome,
				nextScanAfter(result.outcome, finished),
				connection.id,
				startedAt,
			),
		...insertScan(db, connection.id, startedAt, result),
	]);
	return result;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
	const out: T[][] = [];
	for (let start = 0; start < items.length; start += size)
		out.push(items.slice(start, start + size));
	return out;
}

/** An insight's fingerprint is a digest; Guard's own findings about an account have a prefix. */
const INSIGHT_FINGERPRINT = /^[0-9a-f]{64}$/;

/**
 * Holds the open findings about zones when no insight, dismissed and resolved ones included, names
 * one. Cloudflare sends a token without the zone permission the account's own insights and no error,
 * which must not pass for every zone being fixed. Once they are dismissed, nothing is held.
 */
async function withUnseenZones(db: Database, connection: Claimed, seen: Seen): Promise<Seen> {
	const { insights, traffic } = seen;
	if (!insights || insights.some((insight) => insight.zoneTag !== null)) return seen;
	let names = traffic?.zones?.map((zone) => zone.name) ?? [];
	const listed = names.length > 0;
	if (!listed) {
		// The token may not list them either: then the zones it last saw count.
		const { results } = await db.$client
			.prepare("SELECT name FROM traffic_zone WHERE connection_id = ?1")
			.bind(connection.id)
			.all<{ name: string }>();
		names = results.map((row) => row.name);
	}
	const inZone = (subject: string) => {
		const host = subject.toLowerCase().replace(/\.$/, "");
		return names.some((name) => host === name || host.endsWith(`.${name}`));
	};
	if (names.length === 0 || insights.some((insight) => inZone(insight.subject))) return seen;
	const { results: open } = await db.$client
		.prepare(
			`SELECT fingerprint, subject FROM finding WHERE connection_id = ?1 AND source = 'cloudflare'
				AND resolved_at IS NULL AND dismissed_at IS NULL`,
		)
		.bind(connection.id)
		.all<{ fingerprint: string; subject: string }>();
	const held = open
		.filter((row) => INSIGHT_FINGERPRINT.test(row.fingerprint) && inZone(row.subject))
		.map((row) => row.fingerprint);
	if (held.length === 0) return seen;
	return {
		...seen,
		held: [...seen.held, ...held],
		zonesUnseen: true,
		// Storing an empty list would forget the zones, and the next scan would close the findings.
		traffic: traffic && !listed ? { ...traffic, statements: [] } : traffic,
	};
}

/**
 * Stores what the traffic read found, in a batch of its own: a traffic write that fails must not
 * keep the insights from being recorded. If it does fail, nothing of the traffic is judged, and
 * the findings it made stay as they are until a scan can store it.
 */
async function withTraffic(
	db: Database,
	connection: Claimed,
	seen: Seen,
	claimedAt: number,
): Promise<Seen> {
	let traffic = seen.traffic;
	if (traffic && traffic.statements.length > 0) {
		try {
			await db.$client.batch(whileClaimed(db, connection.id, claimedAt, traffic.statements));
		} catch (error) {
			console.error(
				`scan: could not store traffic ${error instanceof Error ? error.name : "failure"}`,
			);
			traffic = unstored(connection);
		}
	}
	if (!traffic) return seen;
	return {
		...seen,
		findings: [...seen.findings, ...traffic.findings],
		held: [...seen.held, ...traffic.held],
		traffic,
	};
}

/**
 * Stores what the protection read found, in a batch of its own as the traffic is: a write that
 * fails must not keep the insights from being recorded.
 */
async function withProtection(
	db: Database,
	connection: Claimed,
	seen: Seen,
	claimedAt: number,
): Promise<Seen> {
	let protection = seen.protection;
	if (protection && protection.statements.length > 0) {
		try {
			await db.$client.batch(whileClaimed(db, connection.id, claimedAt, protection.statements));
		} catch (error) {
			console.error(
				`scan: could not store protection ${error instanceof Error ? error.name : "failure"}`,
			);
			protection = unstoredProtection();
		}
	}
	if (!protection) return seen;
	return { ...seen, protection };
}

/**
 * Asks the sites named by the insights Guard can check itself, and says what each such finding
 * becomes. A name outside the account's zones is never asked, nor one whose finding is dismissed,
 * and a finding that was not asked about keeps what the last check made of it.
 */
async function withSiteCheck(
	db: Database,
	connection: Claimed,
	seen: Seen,
	options: FetchOptions,
): Promise<Seen> {
	if (!seen.findings.some((found) => isChecked(found.kind))) return seen;
	const { results } = await db.$client
		.prepare(
			`SELECT fingerprint, severity, resolved_at, dismissed_at, site_state, site_note, site_checked_at
			FROM finding WHERE connection_id = ?1 AND kind IN (SELECT value FROM json_each(?2))`,
		)
		.bind(connection.id, JSON.stringify(CHECKED_KINDS))
		.all<{
			fingerprint: string;
			severity: PresentFinding["severity"];
			resolved_at: number | null;
			dismissed_at: number | null;
			site_state: SiteState;
			site_note: string | null;
			site_checked_at: number | null;
		}>();
	const known = new Map(results.map((row) => [row.fingerprint, row]));
	const zones = seen.traffic?.zones?.filter((zone) => zone.status === "active") ?? [];
	const hosts = new Map<string, HostQuestion & { checkedAt: number }>();
	const hostOf = (found: PresentFinding) => found.subject.toLowerCase().replace(/\.$/, "");
	for (const found of seen.findings) {
		const row = known.get(found.fingerprint);
		if (!isChecked(found.kind) || (row && row.dismissed_at !== null)) continue;
		const host = hostOf(found);
		const zone = hostInZones(host, zones);
		if (!zone) continue;
		const asked = hosts.get(host);
		const checkedAt = row?.site_checked_at ?? 0;
		hosts.set(host, {
			host,
			zone,
			kinds: [...(asked?.kinds ?? []), found.kind],
			checkedAt: Math.min(asked?.checkedAt ?? checkedAt, checkedAt),
		});
	}
	const questions = [...hosts.values()]
		.sort((a, b) => a.checkedAt - b.checkedAt || (a.host < b.host ? -1 : 1))
		.slice(0, MAX_CHECKED_HOSTS);
	const answers = await askSites(questions, options);
	const now = Date.now();
	// Only a listing read whole can say a name's zone has gone: Cloudflare's insights may go on naming
	// zones that left the account long ago (GRD-49). An empty one says nothing, as a token may list no
	// zone at all (see ZONES_UNSEEN).
	const listed = seen.traffic?.listed?.length ? seen.traffic.listed : undefined;
	const findings = seen.findings.map((found) => {
		if (!isChecked(found.kind)) return found;
		const row = known.get(found.fingerprint);
		const dismissed = row !== undefined && row.dismissed_at !== null;
		if (listed && !dismissed && row?.site_state !== "closed" && !inZones(hostOf(found), listed)) {
			// Shown at the lowest severity with a note, not closed: it comes back as it was once its
			// zone is in the account again.
			const site: SiteRecord = {
				severity: "low",
				resolvedAt: null,
				siteState: row?.site_state ?? null,
				siteNote: LEFT_ZONE_NOTE,
				siteCheckedAt: row?.site_checked_at ?? null,
			};
			return { ...found, severity: site.severity, site };
		}
		// A note of a zone that has left is no verdict of the site's: with the zone back, it goes. A
		// listing that failed changes nothing, the note with it.
		const left = listed !== undefined && row?.site_note === LEFT_ZONE_NOTE;
		const site = afterCheck(
			row && {
				severity: left ? found.severity : row.severity,
				resolvedAt: row.resolved_at,
				siteState: row.site_state,
				siteNote: left ? null : row.site_note,
				siteCheckedAt: row.site_checked_at,
			},
			found.severity,
			row && row.dismissed_at !== null ? undefined : answers.get(hostOf(found))?.get(found.kind),
			now,
		);
		return { ...found, severity: site.severity, site };
	});
	return { ...seen, findings };
}

const changesNotRecorded = (db: Database, connectionId: string) =>
	db.$client
		.prepare("UPDATE connection SET changes_outcome = 'unrecorded' WHERE id = ?1")
		.bind(connectionId);

/**
 * Stores what changed in the account, in a batch of its own: if it cannot be written, nothing of it
 * is, and the next scan reads the same entries again.
 */
async function withChanges(db: Database, connection: Claimed, seen: Seen): Promise<Seen> {
	if (!seen.changes) return seen;
	try {
		await db.$client.batch(seen.changes.statements);
	} catch (error) {
		console.error(
			`scan: could not store changes ${error instanceof Error ? error.name : "failure"} connection ${connection.id}`,
		);
		// In a write of its own: the row must not go on saying the last read was fine.
		await changesNotRecorded(db, connection.id)
			.run()
			.catch(() => undefined);
		return { ...seen, changes: null };
	}
	return seen;
}

/**
 * In the upsert: a finding that was filed by hand, was gone for more than the flap period (`?6`)
 * and is there again.
 */
const RETURNED = `finding.track_state IN ('filed', 'proposed') AND excluded.resolved_at IS NULL
	AND excluded.last_seen_at - finding.resolved_at > ?6`;

async function apply(
	db: Database,
	connection: Claimed,
	seen: Seen,
	startedAt: number,
): Promise<ScanResult> {
	const { results: known } = await db.$client
		.prepare(
			"SELECT id, fingerprint, resolved_at, raised_at, last_seen_at, subject, source, kind, dismissed_at, dismissed_by, dismiss_reason, track_state, track_issue_key, track_issue_url, track_filed_at, track_filed_by, fix_requested_at, source_key FROM finding WHERE connection_id = ?1 AND source <> 'credential-incident'",
		)
		.bind(connection.id)
		.all<Known>();
	// A connection's first good scan finds what was already there, which is no alert: those findings
	// count as told. They still show as New to members, who have not seen them.
	// A connection with findings has had one, even where its row was pruned before it was kept.
	const baseline =
		known.length === 0 &&
		(await db.$client
			.prepare("SELECT 1 AS one FROM scan WHERE connection_id = ?1 AND outcome = 'ok' LIMIT 1")
			.bind(connection.id)
			.first()) === null;
	const knownBy = new Map(known.map((row) => [row.fingerprint, row]));
	const present = new Set(seen.findings.map((found) => found.fingerprint));
	const before = new Set(known.map((row) => row.fingerprint));
	const added = seen.findings.filter((found) => !before.has(found.fingerprint));
	const files = { lockfiles: seen.lockfiles ?? [], partial: seen.partial };
	const dismissed = movedFrom(
		added,
		known.flatMap((row) => (row.dismissed_at === null ? [] : { ...row, at: row.dismissed_at })),
		files,
	);
	// A claim (`filing`) belongs to whoever is calling Track for the old finding right now.
	const filed = movedFrom(
		added,
		known.flatMap((row) =>
			row.track_state === "filed" || row.track_state === "proposed"
				? { ...row, at: row.track_filed_at ?? 0 }
				: [],
		),
		files,
	);
	// The signal in Track is the same problem however the lockfile is named. The row that is gone
	// hands its key on, so a replacement does not clear one signal and open another.
	const sourceKeys = movedFrom(
		added,
		known.map((row) => ({ ...row, at: row.last_seen_at })),
		files,
	);
	/** What people did with the same problem in a lockfile that is gone. */
	const carried = (fingerprint: string) => {
		const from = dismissed.get(fingerprint);
		const issue = filed.get(fingerprint);
		const signal = sourceKeys.get(fingerprint);
		return {
			dismissedAt: from?.dismissed_at,
			dismissedBy: from?.dismissed_by,
			dismissReason: from?.dismiss_reason,
			trackState: issue?.track_state,
			trackIssueKey: issue?.track_issue_key,
			trackIssueUrl: issue?.track_issue_url,
			trackFiledAt: issue?.track_filed_at,
			trackFiledBy: issue?.track_filed_by,
			fixRequestedAt: issue?.fix_requested_at,
			sourceKey: signal ? (signal.source_key ?? signal.fingerprint) : undefined,
		};
	};
	// What this scan could not see is not gone: a lockfile it could not read, or part of a
	// repository GitHub did not list.
	const unseen = (row: Known) =>
		seen.partial ||
		seen.unjudged.some((path) => row.subject.endsWith(` in ${path}`)) ||
		seen.held.some((prefix) => row.fingerprint.startsWith(prefix));
	const gone = known.filter(
		(row) => row.resolved_at === null && !present.has(row.fingerprint) && !unseen(row),
	);

	const finished = Date.now();
	// The insight is still there, but the site does the job itself: resolved, not found.
	const closed = (found: PresentFinding) => (found.site?.resolvedAt ?? null) !== null;
	const closedNow = seen.findings.filter(
		(found) => closed(found) && knownBy.get(found.fingerprint)?.resolved_at === null,
	);
	const result: ScanResult = {
		outcome: "ok",
		found: seen.findings.filter((found) => !closed(found)).length,
		added: added.filter((found) => !closed(found)).length,
		resolved: gone.length + closedNow.length,
	};
	const upsert = db.$client.prepare(
		`INSERT INTO finding (id, organization_id, connection_id, fingerprint, source, severity, kind,
			subject, title, url, fixed_version, remediation, remediation_key, first_seen_at, last_seen_at, raised_at, notified_at, hooked_at,
			dismissed_at, dismissed_by, dismiss_reason,
			track_state, track_issue_key, track_issue_url, track_filed_at, track_filed_by, fix_requested_at, source_key,
			resolved_at, site_state, site_note, site_checked_at)
		SELECT json_extract(value, '$.id'), ?1, ?2, json_extract(value, '$.fingerprint'),
			json_extract(value, '$.source'), json_extract(value, '$.severity'), json_extract(value, '$.kind'),
			json_extract(value, '$.subject'), json_extract(value, '$.title'), json_extract(value, '$.url'),
			json_extract(value, '$.fixedVersion'), json_extract(value, '$.remediation'), json_extract(value, '$.remediationKey'), ?3, ?3, json_extract(value, '$.raisedAt'), coalesce(json_extract(value, '$.notifiedAt'), ?5), ?5,
			json_extract(value, '$.dismissedAt'), json_extract(value, '$.dismissedBy'), json_extract(value, '$.dismissReason'),
			json_extract(value, '$.trackState'), json_extract(value, '$.trackIssueKey'), json_extract(value, '$.trackIssueUrl'),
			json_extract(value, '$.trackFiledAt'), json_extract(value, '$.trackFiledBy'), json_extract(value, '$.fixRequestedAt'),
			json_extract(value, '$.sourceKey'), json_extract(value, '$.resolvedAt'),
			json_extract(value, '$.siteState'), json_extract(value, '$.siteNote'), json_extract(value, '$.siteCheckedAt')
		FROM json_each(?4) WHERE true
		ON CONFLICT (organization_id, fingerprint) DO UPDATE SET
			severity = excluded.severity, kind = excluded.kind, subject = excluded.subject,
			title = excluded.title, url = excluded.url, fixed_version = excluded.fixed_version,
			remediation = excluded.remediation, remediation_key = excluded.remediation_key,
			last_seen_at = excluded.last_seen_at, resolved_at = excluded.resolved_at,
			-- A finding nobody was told of, that only now turns serious, is news from now on. What the
			-- first scan found counts as told at first sight, so it has not been told either.
			raised_at = CASE WHEN finding.resolved_at IS NULL AND excluded.resolved_at IS NULL
				AND finding.dismissed_at IS NULL
				AND finding.severity NOT IN ('critical', 'high') AND excluded.severity IN ('critical', 'high')
				AND (finding.notified_at IS NULL OR finding.notified_at = finding.first_seen_at)
				AND (finding.hooked_at IS NULL OR finding.hooked_at = finding.first_seen_at)
				THEN excluded.last_seen_at ELSE excluded.raised_at END,
			site_state = excluded.site_state, site_note = excluded.site_note,
			site_checked_at = excluded.site_checked_at,
			-- Back after the flap period, it is a new problem: what was filed and asked for was the old one.
			track_state = CASE WHEN ${RETURNED} THEN NULL ELSE finding.track_state END,
			track_issue_key = CASE WHEN ${RETURNED} THEN NULL ELSE finding.track_issue_key END,
			track_issue_url = CASE WHEN ${RETURNED} THEN NULL ELSE finding.track_issue_url END,
			track_filed_at = CASE WHEN ${RETURNED} THEN NULL ELSE finding.track_filed_at END,
			track_filed_by = CASE WHEN ${RETURNED} THEN NULL ELSE finding.track_filed_by END,
			fix_requested_at = CASE WHEN ${RETURNED} THEN NULL ELSE finding.fix_requested_at END
		WHERE finding.connection_id = excluded.connection_id`,
	);
	const resolve = db.$client.prepare(
		`UPDATE finding SET resolved_at = ?1, site_note = NULL
		WHERE connection_id = ?2 AND resolved_at IS NULL AND id IN (SELECT value FROM json_each(?3))`,
	);
	await db.$client.batch([
		...chunks(seen.findings, FINDINGS_PER_STATEMENT).map((chunk) =>
			upsert.bind(
				connection.organization_id,
				connection.id,
				finished,
				JSON.stringify(
					chunk.map((found) => {
						const row = knownBy.get(found.fingerprint);
						const { site, ...finding } = found;
						return {
							id: crypto.randomUUID(),
							...finding,
							...site,
							...carried(found.fingerprint),
							// What the site closed is no news: it is not raised, and nobody is told of it.
							...(closed(found) && { notifiedAt: finished }),
							raisedAt:
								row && closed(found)
									? row.raised_at
									: raisedAtFor(
											row && { raisedAt: row.raised_at, resolvedAt: row.resolved_at },
											finished,
										),
						};
					}),
				),
				baseline ? finished : null,
				FLAP_QUIET_MS,
			),
		),
		...chunks(
			gone.map((row) => row.id),
			IDS_PER_STATEMENT,
		).map((ids) => resolve.bind(finished, connection.id, JSON.stringify(ids))),
		db.$client
			.prepare(
				`UPDATE connection SET last_scan_at = ?1, last_scan_outcome = ?8, next_scan_at = ?2,
					${endClaim("?9")}, traffic_outcome = ?3, tokens_outcome = ?4,
					dnssec_outcome = ?5, lockfiles_outcome = ?7 WHERE id = ?6`,
			)
			.bind(
				finished,
				nextScanAfter(
					"ok",
					finished,
					(seen.traffic?.retry ?? false) ||
						(seen.protection?.retry ?? false) ||
						(seen.changes?.behind ?? false),
				),
				seen.traffic?.outcome ?? null,
				seen.tokensOutcome ?? null,
				seen.dnssecOutcome ?? null,
				connection.id,
				seen.lockfilesOutcome ?? null,
				seen.zonesUnseen ? ZONES_UNSEEN : "ok",
				startedAt,
			),
		...insertScan(db, connection.id, startedAt, result),
	]);
	return seen.zonesUnseen ? { ...result, outcome: ZONES_UNSEEN } : result;
}

/**
 * The hourly run: scans the connections whose time has come, one after another, oldest first, until
 * `SCANS_PER_RUN`, `SCAN_BUDGET_MS` or `SCAN_QUERY_BUDGET`. The rest wait for the next hour, and are logged. One whose
 * last scan never finished goes behind the others, so that it cannot hold them up every hour. A
 * connection another scan holds is left to it.
 */
export async function scanDue(deps: ScanDeps, now = Date.now()): Promise<ScansDone> {
	const due = "next_scan_at <= ?1 AND (scan_started_at IS NULL OR scan_started_at < ?2)";
	const { results } = await deps.db.$client
		.prepare(
			`SELECT id, COUNT(*) OVER () AS total FROM connection WHERE ${due}
			ORDER BY scan_started_at IS NOT NULL, next_scan_at, id LIMIT ?3`,
		)
		.bind(now + DUE_SOON_MS, now - SCAN_LEASE_MS, SCANS_PER_RUN)
		.all<{ id: string; total: number }>();
	const started = Date.now();
	let taken = 0;
	let scanned = 0;
	let failed = 0;
	let worked = 0;
	let ours = 0;
	const counted = countingQueries(deps.db);
	for (const { id } of results) {
		if (Date.now() - started >= SCAN_BUDGET_MS || counted.asked() >= SCAN_QUERY_BUDGET) break;
		taken++;
		try {
			const run = await runScan({ ...deps, db: counted.db }, id, { onlyDue: true, now });
			if (run.state === "held") continue;
			if (run.state === "unrecorded") {
				ours++;
				continue;
			}
			scanned++;
			if (run.result.outcome === "ok") worked++;
			else {
				failed++;
				if (run.result.outcome === "unreadable") ours++;
			}
		} catch (error) {
			failed++;
			ours++;
			console.error(`scan: claim ${error instanceof Error ? error.name : "failure"}`);
		}
	}
	const total = results[0]?.total ?? 0;
	if (total > taken) console.warn(`scans: ${total} were due, ${taken} were taken`);
	return { scanned, failed, worked, ours };
}

/** What one run of the scans did. `ours` failed on our side: a token that would not open, a scan
 * that could not be written or claimed. */
export interface ScansDone {
	scanned: number;
	failed: number;
	worked: number;
	ours: number;
}

/**
 * How the scans job went (AGT-420): failed when our side failed one, or when three or more were
 * scanned and none worked. One connection whose own token or service refused it stays that
 * connection's matter, shown on its page. IDLE when nothing was scanned.
 */
export function scansWent(done: ScansDone): boolean | "idle" {
	if (done.ours > 0) return false;
	if (done.scanned === 0) return "idle";
	return !(done.scanned >= 3 && done.worked === 0);
}
