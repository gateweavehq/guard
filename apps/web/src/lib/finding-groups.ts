import type { FindingSeverity, FindingView } from "./connection-schemas";

type FindingGroupView = import("./connection-schemas").FindingGroupView;

const rank: Record<FindingSeverity, number> = {
	critical: 0,
	high: 1,
	moderate: 2,
	low: 3,
	unknown: 4,
};

export function groupKeyOf(finding: FindingView): string {
	// JSON, not a join, so no value with the separator in it can collide with two shorter ones.
	return JSON.stringify([finding.source, finding.kind, finding.title, finding.severity]);
}

/**
 * The rows grouped, most severe group first and then the one with the newest first-seen member,
 * with each group's members ordered by subject so the list of sites reads the same every time.
 * Rows arrive in the page's own order; the first of a group decides nothing but the group's place.
 */
export function groupFindings(rows: FindingView[]): FindingGroupView[] {
	const groups = new Map<string, FindingGroupView>();
	for (const row of rows) {
		const key = groupKeyOf(row);
		const group = groups.get(key);
		if (group) group.members.push(row);
		else groups.set(key, { key, members: [row] });
	}
	const ordered = [...groups.values()];
	for (const group of ordered)
		group.members.sort((a, b) => a.subject.localeCompare(b.subject) || a.id.localeCompare(b.id));
	const severityOf = (group: FindingGroupView) => group.members[0]?.severity ?? "unknown";
	ordered.sort(
		(a, b) =>
			rank[severityOf(a)] - rank[severityOf(b)] ||
			Math.max(...b.members.map((m) => m.firstSeenAt)) -
				Math.max(...a.members.map((m) => m.firstSeenAt)) ||
			a.key.localeCompare(b.key),
	);
	return ordered;
}
