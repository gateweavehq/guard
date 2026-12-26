import * as v from "valibot";
import { describe, expect, it } from "vitest";

import { FindingFilters, SOURCES } from "./connection-schemas";
import { optionalOrDropped } from "./search-schema";

const VALUES: readonly unknown[] = [
	undefined,
	null,
	"",
	" ",
	"x",
	"0",
	"1",
	"2",
	" 3 ",
	"1.5",
	"1e2",
	"0x10",
	"-1",
	"Infinity",
	"9007199254740993",
	"tomorrow",
	"high",
	"dependency",
	"resolved",
	"sign-in",
	"sign-up",
	0,
	1,
	2,
	-1,
	1.5,
	2 ** 53,
	Number.NaN,
	Number.POSITIVE_INFINITY,
	true,
	false,
	[],
	["2"],
	{},
];

const keyed = (value: unknown) => (value === undefined ? {} : { part: value });

function same(expected: (value: unknown) => unknown, schema: v.GenericSchema) {
	const object = v.object({ part: schema });
	for (const value of VALUES)
		expect(v.parse(object, keyed(value)), JSON.stringify(value)).toEqual({ part: expected(value) });
}
describe("page address compatibility", () => {
	it("drops invalid values and preserves defaults", () => {
		same((value) => (typeof value === "string" ? value : undefined), optionalOrDropped(v.string()));
		same(
			(value) => (value === "sign-in" || value === "sign-up" ? value : undefined),
			optionalOrDropped(v.picklist(["sign-in", "sign-up"])),
		);
		same(
			(value) => (typeof value === "boolean" ? value : undefined),
			optionalOrDropped(v.boolean()),
		);
		same(
			(value) => (typeof value === "string" ? value : ""),
			v.optional(v.fallback(v.string(), ""), ""),
		);
	});
	it("keeps the previous filter choices and coercion of page numbers", () => {
		for (const value of VALUES) {
			const input = { severity: value, source: value, status: value, page: value, other: 1 };
			const page = Number(value);
			const choice = (options: readonly string[]) =>
				typeof value === "string" && options.includes(value) ? value : undefined;
			expect(v.parse(FindingFilters, input), JSON.stringify(value)).toEqual({
				severity: choice(["critical", "high", "moderate", "low", "unknown"]),
				source: choice(SOURCES),
				status: choice(["open", "resolved", "dismissed"]),
				page: Number.isSafeInteger(page) && page >= 1 ? page : undefined,
			});
		}
	});
});
