import type { Page } from "@playwright/test";
import { expect, newBrowserContext, test } from "./fixtures";
import { person, signUp, startWorkspace, waitForHydration } from "./helpers";

// What a person meets with a keyboard alone, a screen reader or a narrow screen: where the focus
// is after a press, and what is said there.

const phone = { width: 360, height: 740 };

async function invite(page: Page, slug: string, email: string): Promise<string> {
	await page.goto(`/${slug}/settings/members`);
	await waitForHydration(page);
	await page.getByLabel("Email address").fill(email);
	await page.getByRole("button", { name: "Create invite link" }).click();
	return page.getByLabel("Invite link").inputValue();
}

test("a pressed button keeps the focus while it waits, and the error is tied to the fields", async ({
	page,
}) => {
	let presses = 0;
	let answer = () => {};
	const answered = new Promise<void>((resolve) => {
		answer = resolve;
	});
	await page.route("**/api/auth/sign-in/email", async (route) => {
		presses += 1;
		await answered;
		await route.continue();
	});
	await page.goto("/login");
	await waitForHydration(page);
	await page.getByLabel("Email").fill("nobody@example.com");
	await page.getByLabel("Password").fill("not-the-password");
	const button = page.getByRole("button", { name: "Sign in", exact: true });
	await button.focus();
	await page.keyboard.press("Enter");

	await expect(button).toBeDisabled();
	await expect(button).toBeFocused();
	await page.keyboard.press("Enter");
	await page.getByLabel("Password").press("Enter");
	answer();

	const error = page.getByRole("alert");
	await expect(error).toBeVisible();
	const said = (await error.textContent()) ?? "";
	await expect(page.getByLabel("Password")).toHaveAccessibleDescription(said);
	expect(presses).toBe(1);
});

test("a confirm dialog gives the focus back, or to the section when the row is gone", async ({
	page,
}) => {
	const { slug } = await startWorkspace(page);
	const guest = person("focus");
	await invite(page, slug, guest.email);
	const revoke = page.getByRole("button", { name: "Revoke", exact: true });

	await revoke.click();
	await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
	await expect(revoke).toBeFocused();

	await revoke.click();
	await page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
	await expect(revoke).toHaveCount(0);
	await expect(page.getByRole("heading", { name: "Invite people" })).toBeFocused();
});

test("another page takes the focus to its heading, and the navigation can be skipped", async ({
	page,
}) => {
	await startWorkspace(page);
	await page
		.getByRole("navigation", { name: "Workspace" })
		.getByRole("link", { name: "Connections" })
		.click();
	await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeFocused();

	await page.reload();
	await waitForHydration(page);
	await page.keyboard.press("Tab");
	await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page.locator("main")).toBeFocused();
});

test("on a phone the open menu holds the focus, and fields do not make the page zoom", async ({
	page,
}) => {
	const { slug } = await startWorkspace(page);
	await page.setViewportSize(phone);
	await page.goto(`/${slug}/findings`);
	await waitForHydration(page);
	const open = page.getByRole("button", { name: "Open menu" });
	await open.click();
	const menu = page.getByRole("dialog", { name: "Menu" });
	await expect(menu.locator(":focus")).toHaveCount(1);
	// The page behind can be neither tabbed into nor read.
	await expect(page.locator("main").locator("xpath=..")).toHaveAttribute("inert", "");
	await page.keyboard.press("Escape");
	await expect(open).toBeFocused();

	await page.goto(`/${slug}/settings/members`);
	const size = await page
		.getByLabel("Role for the invited person")
		.evaluate((element) => getComputedStyle(element).fontSize);
	expect(size).toBe("16px");
});

test("a role steps through its choices by arrow keys and is saved on leaving", async ({
	page,
	browser,
	baseURL,
}) => {
	const { slug } = await startWorkspace(page);
	const guest = person("role");
	const invitation = await invite(page, slug, guest.email);
	const context = await newBrowserContext(browser, baseURL);
	try {
		const other = await context.newPage();
		await signUp(other, guest);
		await other.goto(invitation);
		await waitForHydration(other);
		await other.getByRole("button", { name: /^Join / }).click();
		await expect(other).toHaveURL(new RegExp(`/${slug}(/|$)`));
	} finally {
		await context.close();
	}

	let saves = 0;
	page.on("request", (request) => {
		if (request.url().includes("/organization/update-member-role")) saves += 1;
	});
	await page.reload();
	await waitForHydration(page);
	const role = page.getByLabel(`Role of ${guest.name}`);
	await role.focus();
	await page.keyboard.press("ArrowDown");
	await expect(role).toHaveValue("admin");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("ArrowDown");
	expect(saves).toBe(0);
	await page.keyboard.press("Tab");
	await expect(page.getByText(`${guest.name} is now admin`)).toBeVisible();
	expect(saves).toBe(1);
});

test("motion stops for a person who asked for less", async ({ page }) => {
	const { slug } = await startWorkspace(page);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto(`/${slug}/findings`);
	const duration = await page
		.locator("#workspace-sidebar")
		.evaluate((element) => getComputedStyle(element).transitionDuration);
	expect(Number.parseFloat(duration)).toBeLessThanOrEqual(0.001);
});
