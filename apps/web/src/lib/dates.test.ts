import { afterEach, describe, expect, it, vi } from "vitest";
import { formatRelative, formatUtcDay } from "./dates";

/** Use a German locale west of UTC so a missing time zone moves midnight to the previous day. */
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
				super(locales ?? "de-DE", {
					...options,
					timeZone: options?.timeZone ?? "America/Los_Angeles",
				});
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

	it("names months in English and keeps the UTC day west of Greenwich", async () => {
		const { formatUtcDay } = await inAGermanBrowser();
		expect(formatUtcDay("2026-10-27")).toBe("Oct 27");
	});
});

describe("formatRelative", () => {
	const now = Date.parse("2026-12-18T21:00:00Z");
	const minute = 60 * 1000;
	const hour = 60 * minute;
	const day = 24 * hour;
	const as = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

	it("says just now below a minute, in either direction", () => {
		expect(formatRelative(now - 59 * 1000, now)).toBe("just now");
		expect(formatRelative(now + 30 * 1000, now)).toBe("just now");
	});

	it("says one minute ago at exactly a minute", () => {
		expect(formatRelative(now - minute, now)).toBe(as.format(-1, "minute"));
	});

	it("says 23 hours in hours and 24 hours as a day", () => {
		expect(formatRelative(now - 23 * hour, now)).toBe(as.format(-23, "hour"));
		expect(formatRelative(now - 24 * hour, now)).toBe(as.format(-1, "day"));
	});

	it("says a time two days ahead in days", () => {
		expect(formatRelative(now + 2 * day, now)).toBe(as.format(2, "day"));
	});

	it("says 60 days ago in months", () => {
		expect(formatRelative(now - 60 * day, now)).toBe(as.format(-2, "month"));
	});

	it("rounds halves up in both directions", () => {
		expect(formatRelative(now - 36 * hour, now)).toBe(as.format(-1, "day"));
		expect(formatRelative(now + 36 * hour, now)).toBe(as.format(2, "day"));
	});
});

describe("formatUtcDay", () => {
	it("labels the day in UTC", () => {
		expect(formatUtcDay("2026-02-28")).toBe("Feb 28");
		expect(formatUtcDay("2026-03-01")).toBe("Mar 1");
	});
});
