import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FindingFilters, SOURCES } from "./connection-schemas";
import { optionalOrDropped } from "./search-schema";

/**
 * The pages' addresses and the findings API's query moved from zod to Valibot. A part that is not
 * right is dropped either way; these hold the two to the same answer.
 */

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

function same(zod: z.ZodType, valibot: v.GenericSchema) {
	const zodObject = z.object({ part: zod });
	const valibotObject = v.object({ part: valibot });
	for (const value of VALUES) {
		const input = keyed(value);
		expect(v.parse(valibotObject, input), JSON.stringify(value)).toEqual(zodObject.parse(input));
	}
}

describe("a page's address reads as it did with zod", () => {
	it("for text, a choice, a switch, and text that is empty when missing", () => {
		same(z.string().optional().catch(undefined), optionalOrDropped(v.string()));
		same(
			z.enum(["sign-in", "sign-up"]).optional().catch(undefined),
			optionalOrDropped(v.picklist(["sign-in", "sign-up"])),
		);
		same(z.boolean().optional().catch(undefined), optionalOrDropped(v.boolean()));
		same(z.string().catch(""), v.optional(v.fallback(v.string(), ""), ""));
	});

	it("for the Findings page's filters, the page number read from text", () => {
		const zodFilters = z.object({
			severity: z
				.enum(["critical", "high", "moderate", "low", "unknown"])
				.optional()
				.catch(undefined),
			source: z.enum(SOURCES).optional().catch(undefined),
			status: z.enum(["open", "resolved", "dismissed"]).optional().catch(undefined),
			page: z.coerce.number().int().min(1).optional().catch(undefined),
		});
		for (const value of VALUES) {
			const input = { severity: value, source: value, status: value, page: value, other: 1 };
			expect(v.parse(FindingFilters, input), JSON.stringify(value)).toEqual(
				zodFilters.parse(input),
			);
		}
	});
});
