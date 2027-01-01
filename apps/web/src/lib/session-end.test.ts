import { readFileSync } from "node:fs";
import type { AnyRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { openSignedIn, signInAddress, signOutToSignIn } from "./session-end";

describe("the sign-in address", () => {
	it("keeps our own path and the address to fill in", () => {
		expect(signInAddress()).toBe("/login");
		expect(signInAddress({ redirect: "/invite?flow=1", email: "a@example.com" })).toBe(
			"/login?redirect=%2Finvite%3Fflow%3D1&email=a%40example.com",
		);
		expect(signInAddress({ redirect: "//elsewhere.example" })).toBe("/login");
	});
});

describe("signing out", () => {
	it("opens the sign-in page once the session has ended", async () => {
		const open = vi.fn();
		expect(await signOutToSignIn(async () => ({ error: null }), {}, open)).toBeNull();
		expect(open).toHaveBeenCalledWith("/login");
	});

	it("stays and says so when signing out fails", async () => {
		const open = vi.fn();
		const refused = async () => ({ error: { message: "No" } });
		const cutOff = async (): Promise<never> => {
			throw new Error("offline");
		};
		expect(await signOutToSignIn(refused, {}, open)).toBe("No");
		expect(await signOutToSignIn(cutOff, {}, open)).toBe("Something went wrong");
		expect(open).not.toHaveBeenCalled();
	});
});

describe("going on after a sign-in", () => {
	it("drops the kept pages before it loads the next one", async () => {
		const steps: string[] = [];
		const router = {
			clearCache: () => steps.push("clear"),
			invalidate: async () => steps.push("reload"),
			navigate: async ({ href }: { href: string }) => steps.push(href),
		};
		await openSignedIn(router as unknown as AnyRouter, "/page");
		expect(steps).toEqual(["clear", "reload", "/page"]);
	});
});

describe("where a session ends or starts", () => {
	const source = (path: string) => readFileSync(new URL(`../${path}.tsx`, import.meta.url), "utf8");

	it.each(["components/workspace/app-shell", "components/invitation-page", "routes/index"])(
		"%s signs out to a new document",
		(path) => {
			expect(source(path)).toContain("signOutToSignIn(");
			expect(source(path)).not.toContain("await authClient.signOut()");
		},
	);

	it.each(["routes/login", "routes/verify-email"])("%s drops kept pages", (path) => {
		expect(source(path)).toMatch(/openSignedIn\(|clearCache\(\)/);
	});

	it("the account page drops kept pages when it ends the session", () => {
		const account = source("routes/settings.account");
		expect(account.match(/router\.clearCache\(\)/g)).toHaveLength(2);
		expect(account).not.toContain('<Link to="/login">Back to sign-in</Link>');
	});
});
