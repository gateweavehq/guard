import {
	compareSeverity,
	compareVersions,
	dependencyFingerprint,
	type Insight,
	insightFingerprint,
	parseVersion,
	type RepositoryScan,
	type Severity,
} from "@gateweave/guard-scan";
import { parseDependencySubject } from "../../lib/dependency-subject";
import { insightTitle } from "./titles";

/** A problem a scan saw, before it is matched with what Guard already knows. */
export interface PresentFinding {
	fingerprint: string;
	source: "cloudflare" | "dependency";
	severity: Severity;
	kind: string;
	subject: string;
	title: string;
	url: string;
	fixedVersion: string | null;
	/** Cloudflare's own remediation text for an insight; null when it sent none. */
	remediation: string | null;
	/** The translation key Cloudflare sent instead of remediation prose, when it did. */
	remediationKey: string | null;
}

const MAX_TITLE = 300;
const MAX_SUBJECT = 500;
const MAX_REMEDIATION = 1000;

const cut = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** One finding per fingerprint, the most severe when a scan names the same problem twice. */
function dedupe(findings: readonly PresentFinding[]): PresentFinding[] {
	const byFingerprint = new Map<string, PresentFinding>();
	for (const found of findings) {
		const known = byFingerprint.get(found.fingerprint);
		if (!known || compareSeverity(found.severity, known.severity) < 0) {
			byFingerprint.set(found.fingerprint, found);
		}
	}
	return [...byFingerprint.values()];
}

/**
 * An insight that is active and that nobody dismissed in Cloudflare's dashboard is a problem now.
 * One that is resolved or dismissed there is not, which closes its finding.
 */
export async function insightFindings(
	accountId: string,
	insights: readonly Insight[],
): Promise<PresentFinding[]> {
	const present = insights.filter((insight) => insight.status === "active" && !insight.dismissed);
	return dedupe(
		await Promise.all(
			present.map(
				async (insight): Promise<PresentFinding> => ({
					fingerprint: await insightFingerprint(accountId, insight),
					source: "cloudflare",
					severity: insight.severity,
					kind: insight.issueClass,
					subject: cut(insight.subject || accountId, MAX_SUBJECT),
					title: insightTitle(insight.issueClass),
					url: insight.resolveUrl,
					fixedVersion: null,
					remediation: insight.resolveText ? cut(insight.resolveText, MAX_REMEDIATION) : null,
					remediationKey: insight.resolveTextKey,
				}),
			),
		),
	);
}

/**
 * The highest of the versions that fix an advisory, or null when any version installed has no
 * known fix: upgrading to the highest one does not help the version that has none.
 */
export function highestFix(fixes: readonly (string | null)[]): string | null {
	let best: { text: string; version: NonNullable<ReturnType<typeof parseVersion>> } | null = null;
	for (const text of fixes) {
		if (text === null) return null;
		const version = parseVersion(text);
		if (version === null) return null;
		if (best === null || compareVersions(version, best.version) > 0) best = { text, version };
	}
	return best?.text ?? null;
}

export interface RepositoryFindings {
	findings: PresentFinding[];
	/**
	 * Lockfiles this scan could not judge: unreadable, or too large. Findings an earlier scan made
	 * in them stay as they are rather than close because nothing was seen.
	 */
	unjudged: string[];
	/** Every lockfile in the repository, whether this scan could judge it or not. */
	lockfiles: string[];
	/** GitHub listed only part of the repository, so no finding can be called gone. */
	partial: boolean;
	/** How much of the repository's dependencies this scan could check, for the connections page. */
	lockfilesOutcome: LockfilesOutcome;
}

/**
 * `ok`: every lockfile was read. `partial`: GitHub listed only part of the files. `unread`: a
 * lockfile was too large or could not be parsed. `unsupported`: a lockfile Guard does not read,
 * such as `yarn.lock` or `bun.lockb`. `none`: no lockfile at all. The first that applies wins.
 */
export type LockfilesOutcome = "ok" | "partial" | "unread" | "unsupported" | "none";

/** One finding per lockfile, package and advisory, as `dependencyFingerprint` names them. */
export async function dependencyFindings(scan: RepositoryScan): Promise<RepositoryFindings> {
	const found: PresentFinding[] = [];
	const unjudged = [...scan.tooLarge];
	for (const lockfile of scan.lockfiles) {
		if ("unreadable" in lockfile) {
			unjudged.push(lockfile.path);
			continue;
		}
		for (const item of lockfile.vulnerable) {
			const versions = item.versions.map(({ version }) => version).join(", ");
			found.push({
				fingerprint: await dependencyFingerprint(
					scan.repository.id,
					lockfile.path,
					item,
					item.advisory.id,
				),
				source: "dependency",
				severity: item.advisory.severity,
				kind: item.advisory.id,
				// The lockfile's path stays whole at the end: a scan that can't read the lockfile goes by
				// it to keep these findings open (`apply` in scan.ts).
				subject: `${cut(`${item.name}@${versions}`, MAX_SUBJECT)} in ${lockfile.path}`,
				title: cut(item.advisory.summary, MAX_TITLE),
				url: item.advisory.url,
				fixedVersion: highestFix(item.versions.map(({ fixed }) => fixed)),
				remediation: null,
				remediationKey: null,
			});
		}
	}
	const lockfilesOutcome: LockfilesOutcome = scan.truncated
		? "partial"
		: unjudged.length > 0
			? "unread"
			: scan.unsupported.length > 0
				? "unsupported"
				: scan.lockfiles.length === 0
					? "none"
					: "ok";
	return {
		findings: dedupe(found),
		unjudged,
		lockfiles: [...scan.lockfiles.map(({ path }) => path), ...scan.tooLarge, ...scan.unsupported],
		partial: scan.truncated,
		lockfilesOutcome,
	};
}

/** What an admin decided when dismissing a finding. */
export interface Dismissal {
	dismissedAt: number;
	dismissedBy: string | null;
	dismissReason: string | null;
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/**
 * The dismissals that new findings take over. A repository that changes its package manager gets
 * another lockfile in the same folder, and so another fingerprint for the same problem: without
 * this, what an admin had dismissed would be open again. Only a lockfile that is gone hands its
 * dismissals on. While both are there, each is judged on its own.
 */
export function movedDismissals(
	added: readonly Pick<PresentFinding, "fingerprint" | "source" | "kind" | "subject">[],
	known: readonly (Dismissal & Pick<PresentFinding, "source" | "kind" | "subject">)[],
	{ lockfiles, partial }: Pick<RepositoryFindings, "lockfiles" | "partial">,
): Map<string, Dismissal> {
	const moved = new Map<string, Dismissal>();
	// A lockfile GitHub did not list may still be there.
	if (partial) return moved;
	const problem = (found: Pick<PresentFinding, "source" | "kind" | "subject">) => {
		const subject = found.source === "dependency" ? parseDependencySubject(found.subject) : null;
		return (
			subject && {
				lockfile: subject.lockfile,
				key: JSON.stringify([folderOf(subject.lockfile), subject.package, found.kind]),
			}
		);
	};
	const present = new Set(lockfiles);
	const dismissals = new Map<string, Dismissal>();
	for (const row of known) {
		const at = problem(row);
		if (!at || present.has(at.lockfile)) continue;
		const other = dismissals.get(at.key);
		if (other && other.dismissedAt >= row.dismissedAt) continue;
		const { dismissedAt, dismissedBy, dismissReason } = row;
		dismissals.set(at.key, { dismissedAt, dismissedBy, dismissReason });
	}
	for (const found of added) {
		const dismissal = dismissals.get(problem(found)?.key ?? "");
		if (dismissal) moved.set(found.fingerprint, dismissal);
	}
	return moved;
}
