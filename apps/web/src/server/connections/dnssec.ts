import {
	type Dnssec,
	type FetchOptions,
	readDnssec,
	UpstreamError,
	type UpstreamFailure,
	type Zone,
} from "@gateweave/guard-scan";
import type { PresentFinding } from "./findings";

// A zone whose DNSSEC is off, half set up or failing (`readDnssec`). Guard's own check: Security
// Insights makes none about DNSSEC. It reads the zones Traffic listed, one request each, with
// Zone › DNS › Read, an optional permission: a zone that cannot be read keeps its finding as it was.

export const DNSSEC_OFF_KIND = "dnssec_off";
export const DNSSEC_PENDING_KIND = "dnssec_pending";
export const DNSSEC_DS_LEFT_KIND = "dnssec_ds_left";
export const DNSSEC_ERROR_KIND = "dnssec_error";

/** A half-finished change is reported only once it has stood this long, and only when its date is known. */
export const PENDING_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** What every DNSSEC finding of an account's fingerprint starts with. */
export const dnssecPrefix = (accountId: string) => `dnssec:${accountId}:`;

/** One per zone: the finding changes kind as the zone's state does. */
export const dnssecFingerprint = (accountId: string, zoneId: string) =>
	`${dnssecPrefix(accountId)}${zoneId}`;

const settingsOf = (accountId: string, zone: Zone) =>
	`https://dash.cloudflare.com/${accountId}/${encodeURIComponent(zone.name)}/dns/settings`;

const stood = (dnssec: Dnssec, now: number) =>
	dnssec.modifiedOn !== null && now - Date.parse(dnssec.modifiedOn) > PENDING_AFTER_MS;

/** The finding a zone's DNSSEC state makes now, or null. */
export function dnssecFinding(
	accountId: string,
	zone: Zone,
	dnssec: Dnssec,
	now: number,
): PresentFinding | null {
	const base = {
		fingerprint: dnssecFingerprint(accountId, zone.id),
		source: "cloudflare" as const,
		subject: zone.name,
		url: settingsOf(accountId, zone),
		fixedVersion: null,
		remediationKey: null,
	};
	switch (dnssec.status) {
		case "active":
			return null;
		case "disabled":
			return {
				...base,
				severity: "low",
				kind: DNSSEC_OFF_KIND,
				title: `DNSSEC is off for ${zone.name}`,
				remediation:
					"Turn DNSSEC on in the zone's DNS settings, then add the DS record Cloudflare shows at your registrar. Without it, resolvers cannot tell a forged answer for this domain from a real one.",
			};
		case "pending":
			if (!stood(dnssec, now)) return null;
			return {
				...base,
				severity: "low",
				kind: DNSSEC_PENDING_KIND,
				title: `DNSSEC for ${zone.name} was turned on, but the registrar never got its DS record`,
				remediation:
					"Add the DS record from the zone's DNS settings at your registrar. Until it is there, DNSSEC protects nothing.",
			};
		case "pending-disabled":
			if (!stood(dnssec, now)) return null;
			return {
				...base,
				severity: "moderate",
				kind: DNSSEC_DS_LEFT_KIND,
				title: `DNSSEC for ${zone.name} was turned off, but the registrar still has its DS record`,
				remediation:
					"Remove the DS record at your registrar, or turn DNSSEC back on. A DS record left behind can make the domain fail to resolve for validating resolvers.",
			};
		case "error":
			return {
				...base,
				severity: "moderate",
				kind: DNSSEC_ERROR_KIND,
				title: `Cloudflare reports a DNSSEC error for ${zone.name}`,
				remediation:
					"Open the zone's DNS settings and compare the DS record at your registrar with the one Cloudflare shows.",
			};
	}
}

export interface DnssecRead {
	/**
	 * `ok` when every zone was read; `partial` when some were and others were not, as with a token
	 * scoped to some zones; else the failure kind of the first zone, when none could be read, so the
	 * connections page can say the check is off. Null when there were no zones to read because
	 * Traffic could not list them; Traffic says why.
	 */
	outcome: "ok" | "partial" | UpstreamFailure | null;
	findings: PresentFinding[];
	/** Fingerprint prefixes this scan could not judge, whose findings stay as they are. */
	held: string[];
}

/** How many zones are read at once: one request each, so an account of many zones fits a scan. */
export const DNSSEC_CONCURRENCY = 6;
/**
 * How long DNSSEC may take of a scan. Zones not read by then, started or not, are held, not judged,
 * so a slow Cloudflare never keeps the scan past its lease, and the next scan reads them.
 */
export const DNSSEC_BUDGET_MS = 20_000;

/**
 * Which failure to show when several zones failed differently: a refusal says what to fix, so it
 * wins over a failure that passes with time, whichever came first.
 */
const PRECEDENCE: readonly UpstreamFailure[] = ["unauthorized", "forbidden"];
const weightOf = (failure: UpstreamFailure) => {
	const at = PRECEDENCE.indexOf(failure);
	return at === -1 ? PRECEDENCE.length : at;
};

// The golden ratio spreads consecutive days' starts across any list without storing a cursor.
export function firstZone(now: number, count: number): number {
	const day = Math.floor(now / 86_400_000);
	return Math.floor(((day * 0.618033988749895) % 1) * count);
}

/** Reads the DNSSEC state of each zone Traffic listed. Never fails the scan. */
export async function readConnectionDnssec(
	accountId: string,
	token: string,
	options: FetchOptions,
	zones: readonly Zone[] | null,
	now: number,
	limits: { concurrency: number; budgetMs: number } = {
		concurrency: DNSSEC_CONCURRENCY,
		budgetMs: DNSSEC_BUDGET_MS,
	},
): Promise<DnssecRead> {
	if (zones === null) return { outcome: null, findings: [], held: [dnssecPrefix(accountId)] };
	// The budget also stops requests already running: a zone that stalls is held, not waited on.
	const budget = AbortSignal.timeout(limits.budgetMs);
	const signal = options.signal ? AbortSignal.any([options.signal, budget]) : budget;
	type ZoneRead = { zone: Zone; dnssec: Dnssec } | { zone: Zone; failure: UpstreamFailure };
	const first = firstZone(now, zones.length);
	const { concurrency } = limits;
	const read = await mapLimited(zones, first, concurrency, async (zone): Promise<ZoneRead> => {
		if (budget.aborted) return { zone, failure: "unavailable" };
		try {
			return { zone, dnssec: await readDnssec({ token }, zone.id, { ...options, signal }) };
		} catch (error) {
			if (options.signal?.aborted) throw error;
			if (budget.aborted) return { zone, failure: "unavailable" };
			if (!(error instanceof UpstreamError)) {
				console.error(`scan: dnssec ${error instanceof Error ? error.name : "failure"}`);
			}
			return { zone, failure: error instanceof UpstreamError ? error.failure : "invalid_response" };
		}
	});
	const findings: PresentFinding[] = [];
	const held: string[] = [];
	let failure: UpstreamFailure | null = null;
	let readCount = 0;
	for (const result of read) {
		const { zone } = result;
		if (!("dnssec" in result)) {
			held.push(dnssecFingerprint(accountId, zone.id));
			if (failure === null || weightOf(result.failure) < weightOf(failure)) {
				failure = result.failure;
			}
			continue;
		}
		const { dnssec } = result;
		readCount++;
		// A pending state with no date cannot be aged: it may be the same zone a finding was opened
		// for days ago. It is held, so that finding is not closed; a new one still opens nothing.
		if (
			(dnssec.status === "pending" || dnssec.status === "pending-disabled") &&
			!dnssec.modifiedOn
		) {
			held.push(dnssecFingerprint(accountId, zone.id));
			continue;
		}
		const found = dnssecFinding(accountId, zone, dnssec, now);
		if (found) findings.push(found);
	}
	const outcome = failure === null ? "ok" : readCount > 0 ? "partial" : failure;
	return { outcome, findings, held };
}

/** `work` on each item, at most `limit` at once, the answers in the items' order. */
async function mapLimited<T, R>(
	items: readonly T[],
	first: number,
	limit: number,
	work: (item: T) => Promise<R>,
): Promise<R[]> {
	const answers: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const at = (first + next++) % items.length;
			answers[at] = await work(items[at] as T);
		}
	};
	await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
	return answers;
}
