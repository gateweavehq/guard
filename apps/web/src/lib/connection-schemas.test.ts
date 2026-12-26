import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	MAX_CONNECTIONS as DB_MAX_CONNECTIONS,
	MAX_DISMISS_REASON as DB_MAX_DISMISS_REASON,
	SEVERITIES as DB_SEVERITIES,
	FINDING_SOURCES,
	KEPT_SCANS,
} from "../server/db/connections-schema";
import { ConnectionAction, FindingAction, tokenField } from "./connection-input";
import {
	FindingFilters,
	MAX_CONNECTIONS,
	MAX_DISMISS_REASON,
	SEVERITIES,
	SOURCES,
	searchableText,
} from "./connection-schemas";

describe("what pages and the database agree on", () => {
	it("keeps the page's limits and words the same as the database's", () => {
		expect(MAX_CONNECTIONS).toBe(DB_MAX_CONNECTIONS);
		expect(MAX_CONNECTIONS).toBe(50);
		expect(MAX_DISMISS_REASON).toBe(DB_MAX_DISMISS_REASON);
		expect([...SEVERITIES]).toEqual([...DB_SEVERITIES]);
		expect([...SOURCES]).toEqual([...FINDING_SOURCES]);
		expect(KEPT_SCANS).toBe(30);
	});
});

describe("tokenField", () => {
	it("takes 20 to 400 printable characters with no spaces, trimmed", () => {
		expect(v.parse(tokenField, `  ${"a".repeat(20)}  `)).toBe("a".repeat(20));
		expect(v.safeParse(tokenField, "a".repeat(400)).success).toBe(true);
		for (const odd of [
			"a".repeat(19),
			"a".repeat(401),
			`${"a".repeat(20)} b`,
			`${"a".repeat(20)}é`,
			"",
		]) {
			expect(v.safeParse(tokenField, odd).success, odd).toBe(false);
		}
	});
});

describe("ConnectionAction", () => {
	const token = "t".repeat(30);

	it("lowercases an account id and turns down one that is not 32 hex characters", () => {
		const id = "023E105F4ECEF8AD9CA31A8372D0C353";
		const parsed = v.parse(ConnectionAction, {
			action: "connect-cloudflare",
			accountId: id,
			token,
		});
		expect(parsed).toMatchObject({ accountId: id.toLowerCase() });
		for (const bad of ["", "xyz", id.slice(1), `${id}0`, id.replace("0", "g")]) {
			expect(
				v.safeParse(ConnectionAction, { action: "connect-cloudflare", accountId: bad, token })
					.success,
			).toBe(false);
		}
	});

	it("drops an empty name and refuses a long one", () => {
		const parsed = v.parse(ConnectionAction, {
			action: "connect-github",
			repository: "a/b",
			token,
			name: "   ",
		});
		expect("name" in parsed && parsed.name).toBeUndefined();
		expect(
			v.safeParse(ConnectionAction, {
				action: "connect-github",
				repository: "a/b",
				token,
				name: "n".repeat(101),
			}).success,
		).toBe(false);
	});
});

describe("searchableText", () => {
	it("keeps what the filter takes, and cuts no character in two", () => {
		expect(searchableText("tls")).toBe("tls");
		const cut = searchableText(`${"x".repeat(199)}😀 and more`);
		expect(cut).toBe("x".repeat(199));
		for (const text of [cut, searchableText("x".repeat(500))]) {
			expect(v.parse(FindingFilters, { q: text }).q).toBe(text);
		}
	});
});

describe("FindingAction and FindingFilters", () => {
	it("needs a reason of at most 200 characters to dismiss", () => {
		expect(
			v.safeParse(FindingAction, { action: "dismiss", id: "x", reason: "a".repeat(200) }).success,
		).toBe(true);
		for (const reason of ["", "  ", "a".repeat(201)]) {
			expect(v.safeParse(FindingAction, { action: "dismiss", id: "x", reason }).success).toBe(
				false,
			);
		}
	});

	it("ignores filters it does not know instead of trusting them", () => {
		expect(v.parse(FindingFilters, { severity: "bogus", source: "x", status: "y" })).toEqual({
			severity: undefined,
			source: undefined,
			status: undefined,
		});
		expect(
			v.parse(FindingFilters, {
				severity: "high",
				source: "dependency",
				status: "resolved",
				page: "2",
			}),
		).toEqual({
			severity: "high",
			source: "dependency",
			status: "resolved",
			page: 2,
		});
		for (const page of ["0", "1.5", "tomorrow"]) {
			expect(v.parse(FindingFilters, { page }).page).toBeUndefined();
		}
	});
});
