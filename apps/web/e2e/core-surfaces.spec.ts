import type { BrowserContext, Page } from "@playwright/test";
import { CORE_PERSON, CORE_WORKSPACE } from "./core-rows";
import { expect, test, withLocalBrowserContext } from "./fixtures";
import { waitForHydration } from "./helpers";

// The core surfaces with real rows: protection, findings and traffic render what a scan wrote,
// and a browser proves the reading path end to end. The rows are in the database before the
// server starts (core-rows.ts), as no Cloudflare account exists in a test run.

async function signIn(page: Page): Promise<void> {
	await page.goto("/login");
	await waitForHydration(page);
	await page.getByLabel("Email").fill(CORE_PERSON.email);
	await page.getByLabel("Password").fill(CORE_PERSON.password);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

// Run the read-only cases on one worker while keeping each case independent.
test.describe.configure({ mode: "default", timeout: 180_000 });

const slug = CORE_WORKSPACE.slug;
let session: Awaited<ReturnType<BrowserContext["storageState"]>>;
test.beforeAll(async ({ browser, baseURL }) => {
	await withLocalBrowserContext(browser, baseURL, {}, async (context) => {
		await signIn(await context.newPage());
		session = await context.storageState();
	});
});

test.use({
	// biome-ignore lint/correctness/noEmptyPattern: Playwright needs the fixture pattern
	storageState: async ({}, use) => {
		await use(session);
	},
});

test("the protection page shows the seeded zone's states", async ({ page }) => {
	const response = await page.goto(`/${slug}/protection`, { waitUntil: "load" });
	await waitForHydration(page);
	expect(response?.status(), "protection: status").toBe(200);
	await expect(page, "protection: the exact route").toHaveURL(new RegExp(`/${slug}/protection/?$`));
	await expect(
		page.getByRole("heading", { level: 1 }).first(),
		"protection: the intended page",
	).toContainText("Protection");
	const zoneHeading = page.getByRole("heading", { level: 3, name: "example-e2e.com", exact: true });
	await expect(zoneHeading).toBeVisible();
	const zone = page.getByRole("listitem").filter({ has: zoneHeading });
	await expect(zone.getByText("Plan: free")).toBeVisible();
	const checklist = zone.getByRole("list", { name: "Checklist", exact: true });
	const rateLimit = checklist.getByRole("listitem").filter({
		has: page.getByText("Rate limiting rules", { exact: true }),
	});
	const botFightMode = checklist.getByRole("listitem").filter({
		has: page.getByText("Bot Fight Mode", { exact: true }),
	});
	await expect(rateLimit.getByText("3 rules, 2 on", { exact: true })).toBeVisible();
	await expect(botFightMode.getByText("On", { exact: true })).toBeVisible();
});

test("the findings page lists the seeded findings", async ({ page }) => {
	const response = await page.goto(`/${slug}/findings`, { waitUntil: "load" });
	await waitForHydration(page);
	expect(response?.status(), "findings: status").toBe(200);
	await expect(page, "findings: the exact route").toHaveURL(new RegExp(`/${slug}/findings/?$`));
	await expect(
		page.getByRole("heading", { level: 1 }).first(),
		"findings: the intended page",
	).toContainText("Findings");
	await expect(page.getByText("E2E finding: TLS 1.0 still on")).toBeVisible();
	await expect(page.getByText("E2E finding: minor cipher note")).toBeVisible();
});

test("a link opens the right group and scrolls to the finding on a phone", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`/${slug}/findings#finding-e2e-site-11`);
	await waitForHydration(page);
	const group = page.locator("details").filter({ has: page.locator("#finding-e2e-site-11") });
	await expect(group).toHaveJSProperty("open", true);
	const target = page.locator("#finding-e2e-site-11");
	await expect(target).toBeInViewport();
	await expect(target.getByText("site-11.example")).toBeVisible();
	await expect(target.getByRole("button", { name: "Dismiss" })).toBeVisible();
	await expect(page.getByText("2 groups · 13 findings")).toBeVisible();
	await expect(group.getByText("E2E finding: TLS 1.0 still on", { exact: true })).toHaveCount(1);
	const summary = group.locator("summary");
	await summary.press("Space");
	await expect(target).toBeHidden();
	await expect(summary).toContainText("and 9 more");
	await expect(summary).not.toContainText("site-11.example");
	await summary.press("Enter");
	await expect(target).toBeVisible();
});

test("phone filters keep their values in the address and can be cleared while folded", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`/${slug}/findings`);
	await waitForHydration(page);
	const filter = page.getByRole("button", { name: /^Filter/ });
	const severity = page.getByLabel("Severity", { exact: true });
	await expect(severity).toBeHidden();
	await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
	await filter.click();
	await severity.selectOption("low");
	await expect(page).toHaveURL(/severity=low/);
	await expect(page.getByText("1 found.", { exact: true })).toBeVisible();
	await expect(page.getByText(/^Last scan /)).toBeVisible();
	await filter.click();
	await expect(severity).toBeHidden();
	await expect(filter).toContainText("1");
	await page.getByRole("button", { name: "Clear all" }).click();
	await expect(page).toHaveURL(new RegExp(`/${slug}/findings$`));
	await expect(page.getByText("2 groups · 13 findings")).toBeVisible();
	await page.goBack();
	await expect(filter).toContainText("1");
	await filter.click();
	await expect(severity).toHaveValue("low");
});

test("the search field on the findings page follows a search made with Ctrl K", async ({
	page,
}) => {
	await page.goto(`/${slug}/findings`);
	await waitForHydration(page);
	const field = page.getByRole("searchbox", { name: "Search" });
	await field.fill("cipher");
	await field.press("Enter");
	await expect(page).toHaveURL(/q=cipher/);
	await expect(field, "the keyboard stays in the field").toBeFocused();

	await page.keyboard.press("Control+k");
	await page.getByRole("dialog", { name: "Search" }).getByRole("combobox").fill("insecure_tls");
	await page.keyboard.press("Enter");
	await expect(page.getByText("E2E finding: TLS 1.0 still on")).toBeVisible();
	await expect(page.getByText("E2E finding: minor cipher note")).toHaveCount(0);
	await expect(field).toHaveValue("insecure_tls");

	// Back in the browser is a search as well.
	await page.goBack();
	await expect(page.getByText("E2E finding: minor cipher note")).toBeVisible();
	await expect(field).toHaveValue("cipher");
});

test("Ctrl K says that it searches the start of a text that is too long", async ({ page }) => {
	await page.goto(`/${slug}/findings`);
	await waitForHydration(page);
	await page.keyboard.press("Control+k");
	const search = page.getByRole("dialog", { name: "Search" });
	await search.getByRole("combobox").fill("x".repeat(201));
	await search
		.getByRole("option", { name: "Search findings for the first 200 characters of this text" })
		.click();
	await expect(page.getByRole("searchbox", { name: "Search" })).toHaveValue("x".repeat(200));
	await expect(page.getByText("No findings match.")).toBeVisible();
});

test("the traffic page shows the seeded day counts", async ({ page }) => {
	const response = await page.goto(`/${slug}/traffic`, { waitUntil: "load" });
	await waitForHydration(page);
	expect(response?.status(), "traffic: status").toBe(200);
	await expect(page, "traffic: the exact route").toHaveURL(new RegExp(`/${slug}/traffic/?$`));
	await expect(
		page.getByRole("heading", { level: 1 }).first(),
		"traffic: the intended page",
	).toContainText("Traffic");
	const zoneHeading = page.getByRole("heading", { level: 2, name: "example-e2e.com", exact: true });
	await expect(zoneHeading).toBeVisible();
	const zone = page.getByRole("listitem").filter({ has: zoneHeading });
	await expect(
		zone.getByRole("heading", { name: "Stopped or challenged requests per day", exact: true }),
		"traffic: the seeded chart",
	).toBeVisible();
	// The zone total sums the action rows. The host count describes some of the same requests.
	await expect(
		zone.getByText(/^Stopped or challenged requests per day, .+: 79 in all, at most 49 on /),
		"traffic: the seeded totals",
	).toBeVisible();
});

test.describe("in a browser far from the server, in another language", () => {
	test.use({
		locale: "de-DE",
		// Where it is another day than in UTC, which is what the server writes.
		timezoneId: new Date().getUTCHours() < 12 ? "Etc/GMT+12" : "Pacific/Kiritimati",
	});

	// Each page is loaded from the server; the fixture fails the test when React renders one again.
	test("pages keep the server's page and show the reader's times", async ({ page }) => {
		// As when minutes pass between the server's page and the browser's first render of it.
		await page.clock.setSystemTime(Date.now() + 5 * 60_000);
		for (const path of ["connections", "protection", "findings", "settings/members"]) {
			await page.goto(`/${slug}/${path}`);
			await waitForHydration(page);
			const times = page.getByRole("main").locator("time[title]");
			await expect(times.first(), path).not.toHaveAttribute("title", /UTC/);
			const titles = await times.evaluateAll((all) =>
				all.map((time) => time.getAttribute("title")),
			);
			expect(titles.join("\n"), path).not.toContain("UTC");
		}
	});
});
