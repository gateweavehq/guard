import { describe, expect, it } from "vitest";
import { badgeText, isNewSince } from "./new-findings";

describe("isNewSince", () => {
	const seenAt = 1_000;

	it("is new when open and raised after the member last looked", () => {
		expect(isNewSince({ raisedAt: seenAt + 1, status: "open" }, seenAt)).toBe(true);
	});

	it("is not new when raised at or before the member last looked", () => {
		expect(isNewSince({ raisedAt: seenAt, status: "open" }, seenAt)).toBe(false);
		expect(isNewSince({ raisedAt: seenAt - 1, status: "open" }, seenAt)).toBe(false);
	});

	it("is never new when resolved or dismissed, however late it was raised", () => {
		expect(isNewSince({ raisedAt: seenAt + 1, status: "resolved" }, seenAt)).toBe(false);
		expect(isNewSince({ raisedAt: seenAt + 1, status: "dismissed" }, seenAt)).toBe(false);
	});
});

describe("badgeText", () => {
	it("writes the count up to 99, then 99+", () => {
		expect(badgeText(0)).toBe("0");
		expect(badgeText(1)).toBe("1");
		expect(badgeText(99)).toBe("99");
		expect(badgeText(100)).toBe("99+");
	});
});
