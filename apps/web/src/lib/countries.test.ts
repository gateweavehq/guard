import { expect, it } from "vitest";
import { countryName } from "./countries";

it("names a country, and leaves what is no country code", () => {
	expect(["DE", "TR", "T1", "XX", ""].map(countryName)).toEqual([
		"Germany",
		"Türkiye",
		"T1",
		"XX",
		"",
	]);
});
