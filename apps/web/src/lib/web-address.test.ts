import { describe, expect, it } from "vitest";
import { holdsWebAddress } from "./web-address";

describe("holdsWebAddress", () => {
	it.each([
		"http://one.example",
		"see www.one",
		"one.example",
		"go to one.com now",
		"192.168.0.1",
		"one。com",
		"one\uff0ecom",
		"one.\u200bcom",
		"a@one.com",
	])("finds %j", (text) => {
		expect(holdsWebAddress(text)).toBe(true);
	});

	it.each(["Acme Inc.", "St. Louis team", "J. R. Smith", "Version 2.0", "Smith & Sons: Berlin"])(
		"lets %j through",
		(text) => {
			expect(holdsWebAddress(text)).toBe(false);
		},
	);
});
