import * as v from "valibot";
import { optionalOrDropped } from "./search-schema";
import type { TrackLinkView, TrackStatusView } from "./track-schemas";

// What the pages and the endpoints behind them agree on, with nothing of the server in it. The
// schemas are what the server checks every request against; the pages use the same ones to say what
// a field takes.

/** How many connections one workspace may have. The database holds the same number. */
export const MAX_CONNECTIONS = 50;
export const MAX_DISMISS_REASON = 200;
export const MAX_NAME = 100;

export type ConnectionKind = "cloudflare" | "github";
export type FindingSeverity = "critical" | "high" | "moderate" | "low" | "unknown";
export const SOURCES = ["cloudflare", "dependency", "credential-incident"] as const;
export type FindingSource = (typeof SOURCES)[number];
export type FindingStatus = "open" | "resolved" | "dismissed";

export const SEVERITIES: readonly FindingSeverity[] = [
	"critical",
	"high",
	"moderate",
	"low",
	"unknown",
];
export const STATUSES: readonly FindingStatus[] = ["open", "resolved", "dismissed"];

/**
 * How many findings one page of the workspace's Findings screen lists. Each group comes with all
 * its sites and their advice, in the HTML and again in the data the page starts from: 500 made a
 * busy workspace's Resolved tab over a megabyte on a phone.
 */
export const FINDINGS_PER_PAGE = 50;

/** How long the text to look for in the findings may be. */
export const MAX_FINDINGS_SEARCH = 200;

/** The start of a text, as long as the findings can be searched for it. */
export const searchableText = (text: string): string =>
	text
		.slice(0, MAX_FINDINGS_SEARCH)
		// The cut can go through a character of two halves, and half of one has no address.
		.replace(/[\uD800-\uDBFF]$/, "")
		.trim();

/**
 * The Findings page's filters, from its address or the API's query. One that is not right is dropped,
 * not refused. A page arrives as text, and is read as a number first.
 */
export const FindingFilters = v.object({
	severity: optionalOrDropped(v.picklist(["critical", "high", "moderate", "low", "unknown"])),
	source: optionalOrDropped(v.picklist(SOURCES)),
	status: optionalOrDropped(v.picklist(["open", "resolved", "dismissed"])),
	/** Text the title, site or kind has to contain, case aside (WEB-328 R4). */
	q: optionalOrDropped(v.pipe(v.string(), v.maxLength(MAX_FINDINGS_SEARCH))),
	page: optionalOrDropped(
		v.pipe(v.any(), v.transform(Number), v.number(), v.safeInteger(), v.minValue(1)),
	),
});

export type FindingFiltersInput = v.InferInput<typeof FindingFilters>;
export type FindingFiltersOutput = v.InferOutput<typeof FindingFilters>;

export interface ConnectionView {
	id: string;
	kind: ConnectionKind;
	target: string;
	name: string;
	/** The token's last four characters: all of it any page gets. */
	tokenHint: string;
	addedAt: number;
	lastScanAt: number | null;
	/**
	 * `ok`, a failure kind, `unreadable`, `unrecorded` for a scan whose result could not be saved, or
	 * `zones_unseen` for one that worked but was sent nothing about the zones, whose findings stay
	 * open. Null until the first scan finishes.
	 */
	lastScanOutcome: string | null;
	nextScanAt: number;
	openFindings: number;
	/** Present only on the workspace connection designated by the deployment for this pilot. */
	credentialImpact?: "on" | "off";
	/**
	 * How reading WAF and bot traffic went, for a Cloudflare connection: `ok` or a failure kind.
	 * Null for a repository, and until the first scan has run.
	 */
	trafficOutcome: string | null;
	/**
	 * How reading the account's own API tokens went, for a Cloudflare connection: `ok` or a failure
	 * kind. Null for a repository, and until the first scan has run.
	 */
	tokensOutcome: string | null;
	/**
	 * How reading its zones' DNSSEC went, for a Cloudflare connection: `ok` or a failure kind. Null
	 * for a repository, until the first scan, and when Traffic could not list the zones.
	 */
	dnssecOutcome: string | null;
	/**
	 * How much of a repository's dependencies the last scan checked: `ok`, `partial`, `unread`,
	 * `unsupported` or `none`. Null for a Cloudflare connection and until the first scan.
	 */
	lockfilesOutcome: string | null;
	/** What changed in a Cloudflare account; absent for a repository. */
	accountChanges?: AccountChangesView;
}

/** The kinds of change to an account that are listed one by one; the rest are only counted. */
export type ChangeKind =
	| "token_changed"
	| "member_changed"
	| "rule_removed"
	| "dns_unproxied"
	| "tls_weakened"
	| "access_removed";

export interface AccountChangesView {
	/** `ok`, or why the audit log was not read; null before the first try. */
	outcome: string | null;
	/** There is more in the log than has been read. */
	behind: boolean;
	/** The time the changes here are read from, at most 90 days ago; null before a good read. */
	readFrom: number | null;
	/** Cloudflare's own audit log, which says who. */
	logUrl: string;
	/** Newest first. */
	changes: {
		id: string;
		kind: ChangeKind;
		action: "create" | "update" | "delete";
		product: string;
		resourceType: string;
		resourceId: string | null;
		/** How it was done, such as `dash` or `api_token`. */
		context: string | null;
		at: number;
	}[];
	/** Every change of the last 90 days, counted by product. */
	products: { product: string; count: number }[];
}

export interface ConnectionsPage {
	/** Why this server cannot keep tokens, so nothing can be connected; null when it can. */
	sealingProblem: string | null;
	connections: ConnectionView[];
}

export type RemediationSource = "cloudflare" | "guard";

export interface FindingView {
	id: string;
	source: FindingSource;
	severity: FindingSeverity;
	kind: string;
	subject: string;
	title: string;
	url: string;
	fixedVersion: string | null;
	/** What to do about it, when Guard has text; null when neither Cloudflare nor Guard does. */
	remediation: string | null;
	/** Who wrote `remediation`: Cloudflare, or Guard as a clearly marked fallback. */
	remediationSource: RemediationSource | null;
	/** The translation key Cloudflare sent instead of remediation prose, when it did. */
	remediationKey: string | null;
	/** What asking the site showed, for the kinds Guard checks itself; null otherwise. */
	siteNote: string | null;
	firstSeenAt: number;
	lastSeenAt: number;
	/** When it became news (`finding.raised_at`), which is what "New" counts from. */
	raisedAt: number;
	status: FindingStatus;
	dismissReason: string | null;
	connectionId: string;
	connectionName: string;
	connectionKind: ConnectionKind;
	/** Where it stands in Gateweave Track; null when it was never filed there. */
	track: TrackLinkView | null;
}

/**
 * One finding as the Findings page shows it: the same problem of several sites in one row
 * (WEB-328 R4). Two rows are the same finding when their source, kind, title and severity agree:
 * an insight's class is the same problem on every zone, and an advisory the same one in every
 * repository. What differs is the site (`subject`), the connection and the times, which the row
 * lists per member.
 */
export interface FindingGroupView {
	/** What makes its members the same finding, for keys. */
	key: string;
	members: FindingView[];
}

export interface FindingsPage {
	/** Whether the workspace has any connection, which is what tells "nothing yet" from "all clear". */
	hasConnections: boolean;
	/** The page's rows: the same finding of several sites grouped into one (WEB-328 R4). */
	groups: FindingGroupView[];
	/** How many groups match, which may be more than are listed. */
	total: number;
	/** How many findings the matching groups hold between them. */
	members: number;
	/** The page listed, moved back to the last available one when the asked page no longer exists. */
	page: number;
	/** When this member last opened Findings: what "New" is measured from. */
	seenAt: number;
	/** The server's time for this answer, which the page hands back to say it has looked. */
	loadedAt: number;
	track: TrackStatusView;
}

/** One UTC day of a zone: the requests Cloudflare's WAF and bot features stopped or challenged. */
export interface TrafficDayView {
	/** `YYYY-MM-DD`. */
	day: string;
	mitigated: number;
}

/** A day of the chart's fixed window: read (0 when nothing was acted on) or not read yet. */
export interface TrafficSeriesDay {
	day: string;
	state: "read" | "unread";
	mitigated: number;
}

/** This week against the one before, from the days that were read. */
export interface TrafficWeek {
	thisSum: number;
	/** How many of this week's 7 days were read. */
	thisRead: number;
	lastSum: number;
	lastRead: number;
	/** A percentage, only when all 14 days are known and last week was not empty. */
	change: number | null;
}

export interface TrafficRuleView {
	ruleId: string;
	description: string;
	source: string;
	action: string;
	/** An estimate: events are sampled, each counted for the requests it stands for. */
	count: number;
	/** The day's events were cut short, so this is a part of the day. */
	partial: boolean;
}

export interface TrafficNameView {
	name: string;
	count: number;
}

export type TrafficZoneStatus = "ok" | "failed" | "not_scanned" | "no_events";

export interface TrafficZoneView {
	zoneId: string;
	name: string;
	plan: string | null;
	status: TrafficZoneStatus;
	/** A failure kind, when `status` is `failed`. */
	failure: string | null;
	/** The 14 days ending yesterday, oldest first, read or not. */
	series: TrafficSeriesDay[];
	/** Yesterday's top rules. */
	rules: TrafficRuleView[];
	/** The top countries and hosts over the last seven days. */
	countries: TrafficNameView[];
	hosts: TrafficNameView[];
	week: TrafficWeek;
}

export interface TrafficConnectionView {
	id: string;
	name: string;
	/** `ok` or a failure kind; null until a scan has run. */
	outcome: string | null;
	zones: TrafficZoneView[];
}

export interface TrafficPage {
	/** Whether the workspace has a Cloudflare connection, which is what tells "nothing yet" from "no data". */
	hasConnections: boolean;
	/** The last complete UTC day, `YYYY-MM-DD`. */
	yesterday: string;
	connections: TrafficConnectionView[];
}

/** Cloudflare's on-demand scans for an account: 5 in a rolling 24 hours, as Cloudflare counts them. */
export interface CloudflareScanQuotaView {
	limit: number;
	used: number;
	available: number;
	/** When the next may start, as an ISO date: now while some are left, null when unknown. */
	nextAt: string | null;
}

/**
 * What came of asking Cloudflare to scan the account before "Scan now" read it. `completed`: its
 * scan finished, so the read includes fixes made since Cloudflare last looked. `running`: it had
 * not finished when Guard stopped waiting, so the read may not yet. `needs_permission`: the token
 * may not start one. `quota_spent`: the account's 5 for the last 24 hours are used. `failed`:
 * Cloudflare could not be asked. `unconfirmed`: Guard asked, but could not see how it went, since
 * a look failed or the time ran out. In every case but `completed`, Guard read the insights as
 * they were.
 */
export type CloudflareScanState =
	"completed" | "running" | "needs_permission" | "quota_spent" | "failed" | "unconfirmed";

export interface CloudflareScanView {
	state: CloudflareScanState;
	/** Null when no read after the last thing spent says it, rather than a count from before. */
	quota: CloudflareScanQuotaView | null;
}

/** A scan's result, as the page that asked for it shows it. */
export interface ScanSummary {
	outcome: string;
	found: number;
	added: number;
	resolved: number;
	/** For "Scan now" of a Cloudflare account only: Cloudflare's own scan, started first. */
	cloudflareScan?: CloudflareScanView;
}

/** Where a person reads how to let Guard start Cloudflare's own scan. */
export const CLOUDFLARE_SCAN_DOCS =
	"https://github.com/gateweavehq/guard/blob/main/docs/architecture.md#scan-now-and-cloudflares-own-scan";

/**
 * What came of the scan that follows connecting or replacing a token: `recorded` with a summary,
 * `held` when another scan had the connection, `unrecorded` when it ran and its result could not
 * be saved.
 */
export type ScanState = "recorded" | "held" | "unrecorded";

/** What Guard knows of one thing it reads about a zone. `unread` is a zone no scan has read yet. */
export type ProtectionPartView<T> =
	| { state: "ok"; value: T }
	| { state: "none" }
	| { state: "failed"; failure: string }
	| { state: "unread" };

/** A custom WAF rule, as a person reads it. Its expression is never read, so it is not here. */
export interface ProtectionRuleView {
	ruleId: string;
	description: string;
	action: string;
	enabled: boolean;
	/** As Cloudflare writes it, an ISO time; null when it did not say. */
	lastUpdated: string | null;
	/**
	 * What Traffic recorded of this rule on the days it recorded rules: an estimate from sampled
	 * events. Null when no day recorded it, which is not the same as it never acting.
	 */
	acted: { count: number; days: number } | null;
}

export interface ProtectionZoneView {
	connectionId: string;
	connectionName: string;
	/** Cloudflare's account id, for the links into its dashboard. */
	accountId: string;
	zoneId: string;
	name: string;
	plan: string | null;
	/** When Guard last read this zone's protection; null until a scan has. */
	readAt: number | null;
	custom: ProtectionPartView<{ total: number; enabled: number }>;
	managed: ProtectionPartView<{
		rulesets: { id: string; name: string | null; enabled: boolean }[];
	}>;
	rateLimit: ProtectionPartView<{ total: number; enabled: number }>;
	bot: ProtectionPartView<{ fightMode: boolean | null }>;
	securityLevel: ProtectionPartView<{ level: string }>;
	rules: ProtectionRuleView[];
	/** On how many days Traffic recorded the rules that acted in this zone. */
	ruleDays: number;
}

export interface ProtectionPage {
	/** Whether the workspace has a Cloudflare connection, which tells "nothing yet" from "no zones". */
	hasConnections: boolean;
	zones: ProtectionZoneView[];
}
