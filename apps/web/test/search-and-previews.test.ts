import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGuard } from "./guard-worker";

// What a search engine and a shared link get from the built Worker.

const origin = "https://guard.test";

let guard: Awaited<ReturnType<typeof startGuard>>;

beforeAll(async () => {
	guard = await startGuard(origin);
});

afterAll(async () => {
	await guard?.dispose();
});

const open = (address: string) => guard.fetch(address, { redirect: "manual" });
const robots = async (address: string) => (await open(address)).headers.get("x-robots-tag");

describe("what is listed in search", () => {
	it.each(["/", "/login", "/login?mode=sign-up", "/forgot-password"])("%s may be", async (path) => {
		expect(await robots(`${origin}${path}`)).toBeNull();
	});

	it.each([
		"/reset-password?token=x",
		"/verify-email?token=x",
		"/invite/x",
		"/invite",
		"/oauth/consent",
		"/settings/account",
		"/my-team",
		"/my-team/findings",
		"/no/such/page",
	])("%s may not", async (path) => {
		expect(await robots(`${origin}${path}`)).toBe("noindex");
	});

	it.each(["https://guard-staging.test/", "https://guard-staging.test/login"])(
		"nothing on a staging host: %s",
		async (address) => {
			expect(await robots(address)).toBe("noindex");
		},
	);
});

describe("an address no workspace can have", () => {
	it.each(["/robots.txt", "/sitemap.xml", "/favicon.ico", "/admin", "/new", "/admin/findings"])(
		"%s is not found, not a way to sign in",
		async (path) => {
			const response = await open(`${origin}${path}`);
			expect(response.status).toBe(404);
			expect(response.headers.get("location")).toBeNull();
		},
	);

	it("leaves a possible workspace name going to sign-in", async () => {
		const response = await open(`${origin}/my-team/findings`);
		expect(response.status).toBeGreaterThanOrEqual(300);
		expect(response.status).toBeLessThan(400);
		expect(response.headers.get("location")).toContain("/login");
	});
});

describe("the sign-in page", () => {
	it("says what the product does, also where a link to it is shared", async () => {
		const html = await (await open(`${origin}/login`)).text();
		expect(html).not.toContain("sign-in and workspaces so far");
		for (const name of ['name="description"', 'property="og:description"']) {
			expect(html).toMatch(new RegExp(`<meta ${name} content="Security in one place`));
		}
		expect(html).toContain('<meta property="og:title" content="Gateweave Guard"');
		expect(html).toContain('<meta property="og:site_name" content="Gateweave Guard"');
	});
});
