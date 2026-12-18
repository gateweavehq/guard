import { afterEach, describe, expect, it, vi } from "vitest";

/** Loads the module as a German reader's browser would, where the default locale is German. */
async function inAGermanBrowser() {
	const RelativeTimeFormat = Intl.RelativeTimeFormat;
	const DateTimeFormat = Intl.DateTimeFormat;
	vi.stubGlobal("navigator", { language: "de-DE", languages: ["de-DE", "de"] });
	vi.stubGlobal("Intl", {
		...Intl,
		RelativeTimeFormat: class extends RelativeTimeFormat {
			constructor(locales?: Intl.LocalesArgument, options?: Intl.RelativeTimeFormatOptions) {
				super(locales ?? "de-DE", options);
			}
		},
		DateTimeFormat: class extends DateTimeFormat {
			constructor(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
				super(locales ?? "de-DE", options);
			}
		},
	});
	vi.resetModules();
	return import("./dates");
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

describe("dates in a German browser", () => {
	const now = Date.parse("2026-12-18T21:00:00Z");

	it("says relative times in the page's English", async () => {
		const { formatRelative } = await inAGermanBrowser();
		expect(formatRelative(now - 17 * 60 * 60 * 1000, now)).toBe("17 hours ago");
		expect(formatRelative(now + 24 * 60 * 60 * 1000, now)).toBe("tomorrow");
	});

	it("names months in English", async () => {
		const { formatUtcDay } = await inAGermanBrowser();
		expect(formatUtcDay("2026-10-27")).toBe("Oct 27");
	});
});
