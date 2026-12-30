import { describe, expect, it } from "vitest";
import { findingCount, sitePreview } from "./findings-summary";

describe("findings summary", () => {
	it("counts every matching finding, including those on later pages", () => {
		expect(findingCount(0, 0)).toBe("0 found.");
		expect(findingCount(1, 1)).toBe("1 found.");
		expect(findingCount(2, 2)).toBe("2 found.");
		expect(findingCount(500, 500)).toBe("500 found.");
		expect(findingCount(1, 12)).toBe("1 group · 12 findings");
		expect(findingCount(5, 17)).toBe("5 groups · 17 findings");
		expect(findingCount(53, 1234)).toBe("53 groups · 1,234 findings");
	});

	it("shows up to three complete site names and counts only the rest", () => {
		const sites = Array.from({ length: 12 }, (_, i) => ({ subject: `site-${i + 1}.example` }));
		const first = "site-1.example, site-2.example, site-3.example";
		expect(sitePreview(sites.slice(0, 2))).toBe("site-1.example, site-2.example");
		expect(sitePreview(sites.slice(0, 3))).toBe(first);
		expect(sitePreview(sites.slice(0, 4))).toBe(`${first} and 1 more`);
		expect(sitePreview(sites)).toBe(`${first} and 9 more`);
	});
});
