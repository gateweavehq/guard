/**
 * Cloudflare's insights speak of a zone's setting. A site whose own code or host does the same job
 * is safe all the same, so for three kinds of insight Guard asks the site itself (GRD-49): one
 * request over http and one over https, headers only. It follows no redirect, sends no cookie,
 * reads no body and asks no name outside the account's zones. Only what was clearly seen changes a
 * finding, and an uncertain check never closes one (docs/architecture.md, "Asking the site").
 */
import {
	type FetchOptions,
	hostsWithoutAddress,
	type Severity,
	type Zone,
} from "@gateweave/guard-scan";

export const CHECKED_KINDS = [
	"always_https_not_enabled",
	"tls_not_enabled",
	"hsts_not_enabled",
] as const;
export type CheckedKind = (typeof CHECKED_KINDS)[number];
export const isChecked = (kind: string): kind is CheckedKind =>
	(CHECKED_KINDS as readonly string[]).includes(kind);

/** Names asked about in one scan; the rest wait, those asked longest ago first. */
export const MAX_CHECKED_HOSTS = 100;
/** Names asked about at the same time. */
export const PARALLEL_HOSTS = 5;
export const CHECK_TIMEOUT_MS = 5000;

/** `done`: the site does it. `silent`: the name does not answer. `unknown`: change nothing. */
export type Verdict =
	{ outcome: "done" | "lacks"; seen: string } | { outcome: "silent" } | { outcome: "unknown" };

type Probe =
	| { state: "answered"; status: number; location: string | null; hsts: string | null }
	/** No connection, or one with a certificate that does not hold. */
	| { state: "unanswered" }
	/** Too slow, a server error or a refusal: says nothing about the setting. */
	| { state: "uncertain" };

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const REFUSED = new Set([401, 403, 407, 429]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

async function probe(fetcher: Fetcher, url: string): Promise<Probe> {
	try {
		const response = await fetcher(url, {
			method: "HEAD",
			redirect: "manual",
			headers: { "User-Agent": "Gateweave-Guard" },
			signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
		});
		await response.body?.cancel();
		const { status } = response;
		if (status >= 500 || REFUSED.has(status)) return { state: "uncertain" };
		return {
			state: "answered",
			status,
			location: response.headers.get("location"),
			hsts: response.headers.get("strict-transport-security"),
		};
	} catch (error) {
		const name = error instanceof Error ? error.name : "";
		// The runtime's own limit throws too, and says nothing about the site.
		const ours = error instanceof Error && /subrequest/i.test(error.message);
		return {
			state: ours || name === "TimeoutError" || name === "AbortError" ? "uncertain" : "unanswered",
		};
	}
}

/** Whether a redirect from `http://host/` leads to https on the same host. */
function toHttps(host: string, answer: Extract<Probe, { state: "answered" }>): boolean {
	if (!REDIRECTS.has(answer.status) || answer.location === null) return false;
	try {
		const target = new URL(answer.location, `http://${host}/`);
		return target.protocol === "https:" && target.hostname === host;
	} catch {
		return false;
	}
}

const maxAge = (header: string | null) =>
	Number(/(?:^|;)\s*max-age\s*=\s*"?(\d+)/i.exec(header ?? "")?.[1] ?? 0);

function judge(kind: CheckedKind, host: string, http?: Probe, https?: Probe): Verdict {
	if (kind === "always_https_not_enabled") {
		if (http?.state !== "answered") return { outcome: "unknown" };
		return toHttps(host, http)
			? { outcome: "done", seen: `http://${host} redirects to https` }
			: {
					outcome: "lacks",
					seen: `http://${host} answered ${http.status} without a redirect to https on the same name`,
				};
	}
	if (https?.state === "unanswered" && http?.state === "answered") {
		return { outcome: "lacks", seen: `http://${host} answers and https://${host} does not` };
	}
	if (https?.state !== "answered") return { outcome: "unknown" };
	if (kind === "tls_not_enabled") {
		return { outcome: "done", seen: `https://${host} answers with a valid certificate` };
	}
	return maxAge(https.hsts) > 0
		? { outcome: "done", seen: `https://${host} sends Strict-Transport-Security` }
		: { outcome: "lacks", seen: `https://${host} sends no Strict-Transport-Security` };
}

/** A host name of the zone, as it may be asked for; null for anything else. */
export function hostInZones(subject: string, zones: readonly Zone[]): Zone | null {
	if (
		!/^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*$/.test(subject)
	) {
		return null;
	}
	return zones.find((zone) => subject === zone.name || subject.endsWith(`.${zone.name}`)) ?? null;
}

export interface HostQuestion {
	host: string;
	zone: Zone;
	kinds: readonly CheckedKind[];
}

/** What one name says about the settings asked of it. */
async function askHost(
	{ host, zone, kinds }: HostQuestion,
	options: FetchOptions,
	fetcher: Fetcher,
): Promise<Map<CheckedKind, Verdict>> {
	const all = (outcome: "silent" | "unknown") =>
		new Map(kinds.map((kind) => [kind, { outcome } as Verdict]));
	try {
		if ((await hostsWithoutAddress(zone, [host], options)).has(host)) return all("silent");
	} catch {
		return all("unknown");
	}
	const wantsHttp = kinds.includes("always_https_not_enabled");
	const wantsHttps = kinds.some((kind) => kind !== "always_https_not_enabled");
	let [http, https] = await Promise.all([
		wantsHttp ? probe(fetcher, `http://${host}/`) : undefined,
		wantsHttps ? probe(fetcher, `https://${host}/`) : undefined,
	]);
	// One that does not connect is read beside the other: both silent is a name that is gone.
	if (http?.state === "unanswered") https ??= await probe(fetcher, `https://${host}/`);
	if (https?.state === "unanswered") http ??= await probe(fetcher, `http://${host}/`);
	if (http?.state === "unanswered" && https?.state === "unanswered") return all("silent");
	return new Map(kinds.map((kind) => [kind, judge(kind, host, http, https)]));
}

/** Asks each name, a few at a time. The caller keeps to `MAX_CHECKED_HOSTS`. */
export async function askSites(
	questions: readonly HostQuestion[],
	options: FetchOptions = {},
	fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<Map<string, Map<CheckedKind, Verdict>>> {
	const answers = new Map<string, Map<CheckedKind, Verdict>>();
	let next = 0;
	const worker = async () => {
		while (next < questions.length) {
			const question = questions[next++] as HostQuestion;
			answers.set(question.host, await askHost(question, options, fetcher));
		}
	};
	await Promise.all(Array.from({ length: Math.min(PARALLEL_HOSTS, questions.length) }, worker));
	return answers;
}

/**
 * Where a finding stands with the check: never closed by it; `closed` by it; `flapped`, open again
 * after that; or `confirming`, seen done once since. A site that comes and goes is closed again
 * only after two checks in a row, so it does not open and close its issue on every scan.
 */
export type SiteState = "closed" | "flapped" | "confirming" | null;

/** What a finding carries from the check from one scan to the next. */
export interface SiteRecord {
	severity: Severity;
	resolvedAt: number | null;
	siteState: SiteState;
	siteNote: string | null;
	siteCheckedAt: number | null;
}

export const SILENT_NOTE = "This name does not answer.";

/** Said of a finding about a name that is in none of the account's zones, in any status. */
export const LEFT_ZONE_NOTE = "This name is not in a zone of this account any more.";

/** Whether `host` is a zone's name or a name under it. */
export const inZones = (host: string, zones: readonly Zone[]) =>
	zones.some((zone) => host === zone.name || host.endsWith(`.${zone.name}`));

/**
 * The record after this scan. `known` is what was stored, `insight` the severity Cloudflare gives,
 * and `verdict` what the site said, undefined when it was not asked.
 */
export function afterCheck(
	known: SiteRecord | undefined,
	insight: Severity,
	verdict: Verdict | undefined,
	now: number,
): SiteRecord {
	const state = known?.siteState ?? null;
	if (!verdict || verdict.outcome === "unknown") {
		const closed = state === "closed";
		// An open finding keeps what the last clear check said of it, its severity with it.
		const open = !closed && known?.resolvedAt === null && known.siteNote !== null;
		return {
			severity: closed || open ? (known as SiteRecord).severity : insight,
			resolvedAt: closed ? (known?.resolvedAt ?? null) : null,
			siteState: state,
			siteNote: closed || open ? (known?.siteNote ?? null) : null,
			siteCheckedAt: verdict ? now : (known?.siteCheckedAt ?? null),
		};
	}
	const checked = { severity: insight, resolvedAt: null, siteCheckedAt: now };
	if (verdict.outcome === "done") {
		if (state === "flapped") {
			return {
				...checked,
				siteState: "confirming",
				siteNote: `${verdict.seen}. It closes if the next check sees the same.`,
			};
		}
		return {
			...checked,
			resolvedAt: (state === "closed" && known?.resolvedAt) || now,
			siteState: "closed",
			siteNote: `The site does this itself: ${verdict.seen}.`,
		};
	}
	const siteState = state === null ? null : "flapped";
	return verdict.outcome === "silent"
		? { ...checked, severity: "low", siteState, siteNote: SILENT_NOTE }
		: { ...checked, siteState, siteNote: `Seen at the site: ${verdict.seen}.` };
}
