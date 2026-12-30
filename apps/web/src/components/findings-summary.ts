import { formatNumber } from "#/lib/numbers";

const TEXT = {
	found: (count: string) => `${count} found.`,
	findings: (count: string) => `${count} findings`,
	group: "1 group",
	groups: (count: string) => `${count} groups`,
	more: (sites: string, count: string) => `${sites} and ${count} more`,
};

/** The server pages by group. Both totals cover the whole filtered result. */
export function findingCount(groups: number, members: number): string {
	const total = formatNumber(members);
	if (groups === members) return TEXT.found(total);
	const findings = TEXT.findings(total);
	return `${groups === 1 ? TEXT.group : TEXT.groups(formatNumber(groups))} · ${findings}`;
}

export function sitePreview(sites: ReadonlyArray<{ subject: string }>): string {
	const shown = sites.slice(0, 3);
	const names = shown.map((site) => site.subject).join(", ");
	return shown.length === sites.length
		? names
		: TEXT.more(names, formatNumber(sites.length - shown.length));
}
