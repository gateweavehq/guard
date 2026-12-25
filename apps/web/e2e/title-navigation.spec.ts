import { expect, test } from "./fixtures";
import { waitForHydration } from "./helpers";

// A title set in the browser must not outlive its page: the router applies each route's `head`
// on navigation, so the sign-in page, which names no title of its own, falls back to the
// product's name (MAIL-69).
test("the sign-in page does not keep the reset page's title", async ({ page }) => {
	await page.goto("/forgot-password");
	await waitForHydration(page);
	await expect(page).toHaveTitle("Reset your password · Gateweave Guard");
	await page.evaluate(() => Object.defineProperty(window, "guardTitleProbe", { value: true }));

	await page.getByRole("link", { name: "Back to sign in" }).click();
	await expect(page).toHaveURL(/\/login(?:\?|$)/);
	await expect(page.getByRole("heading", { name: "Sign in to Gateweave Guard" })).toBeVisible();
	// Still the same document: the move happened in the browser, as a person's click does.
	expect(await page.evaluate(() => Reflect.get(window, "guardTitleProbe"))).toBe(true);
	await expect(page).toHaveTitle("Gateweave Guard");
});

test("an invitation that does not work names itself, and leaving it drops the name", async ({
	page,
}) => {
	await page.goto("/invite#synthetic-missing-invitation");
	await waitForHydration(page);
	await expect(page).toHaveTitle("Invitation · Gateweave Guard");
	await page.evaluate(() => Object.defineProperty(window, "guardTitleProbe", { value: true }));

	await page.evaluate(() => window.history.pushState(null, "", "/forgot-password"));
	await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
	await expect(page).toHaveURL(/\/forgot-password$/);
	expect(await page.evaluate(() => Reflect.get(window, "guardTitleProbe"))).toBe(true);
	await expect(page).toHaveTitle("Reset your password · Gateweave Guard");
});
