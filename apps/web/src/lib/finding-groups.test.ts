import { describe, expect, it } from "vitest";
import type { FindingView } from "./connection-schemas";
import { groupFindings, groupKeyOf } from "./finding-groups";

function finding(fields: Partial<FindingView>): FindingView {
	return {
		id: "f1",
		source: "cloudflare",
		severity: "moderate",
		kind: "dmarc",
		subject: "example.com",
		title: "DMARC is not set",
		url: "https://dash.cloudflare.com/",
		fixedVersion: null,
		remediation: null,
		remediationSource: null,
		remediationKey: null,
		siteNote: null,
		firstSeenAt: 1,
		lastSeenAt: 1,
		raisedAt: 1,
		status: "open",
		dismissReason: null,
		connectionId: "c1",
		connectionName: "Main",
		connectionKind: "cloudflare",
		track: null,
		...fields,
	};
}

describe("groupFindings", () => {
	it("joins the same finding of several sites into one row, keeping every member", () => {
		const groups = groupFindings([
			finding({ id: "a", subject: "one.example" }),
			finding({ id: "b", subject: "two.example" }),
			finding({ id: "c", subject: "three.example", kind: "spf", title: "SPF is missing" }),
		]);
		expect(groups).toHaveLength(2);
		const dmarc = groups.find((group) => group.members.length === 2) ?? { key: "", members: [] };
		expect(dmarc.members.map((member) => member.subject)).toEqual(["one.example", "two.example"]);
	});

	it("keeps apart what differs in kind, title, severity or source", () => {
		const base = finding({ id: "a" });
		const rows = [
			base,
			finding({ id: "b", kind: "hsts_not_enabled" }),
			finding({ id: "c", title: "Another title" }),
			finding({ id: "d", severity: "critical" }),
			finding({ id: "e", source: "dependency" }),
		];
		expect(groupFindings(rows)).toHaveLength(5);
	});

	it("orders worst first, then the newest first-seen, with members by subject", () => {
		const groups = groupFindings([
			finding({ id: "a", severity: "low", firstSeenAt: 100 }),
			finding({ id: "b", severity: "critical", firstSeenAt: 5 }),
			finding({ id: "c", severity: "low", firstSeenAt: 200, kind: "spf", title: "SPF is missing" }),
			finding({ id: "d", subject: "z.example" }),
			finding({ id: "e", subject: "a.example" }),
		]);
		// d and e share the defaults (moderate dmarc): critical first, then the moderate pair, then
		// the two low groups newest first-seen first.
		expect(groups.map((group) => group.members[0]?.id)).toEqual(["b", "e", "c", "a"]);
		const dmarc = groups[1] ?? { key: "", members: [] };
		expect(dmarc.members.map((member) => member.subject)).toEqual(["a.example", "z.example"]);
	});

	it("keys only what makes the finding: site, connection and times change nothing", () => {
		expect(groupKeyOf(finding({ subject: "one.example", firstSeenAt: 1 }))).toBe(
			groupKeyOf(finding({ subject: "two.example", firstSeenAt: 999, connectionId: "other" })),
		);
		expect(groupKeyOf(finding({ kind: 'a","' }))).not.toBe(groupKeyOf(finding({ kind: "a" })));
	});
});
