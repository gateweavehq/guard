import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import { startWorkspace, waitForAnimations, waitForHydration } from "./helpers";

test("Ctrl K goes to pages and settings, and takes any other text to the findings", async ({
	page,
}) => {
	const { slug } = await startWorkspace(page);
	await page.goto(`/${slug}/findings`);
	await waitForHydration(page);
	const search = page.getByRole("dialog", { name: "Search" });
	const box = search.getByRole("combobox");

	await page.keyboard.press("Control+k");
	await expect(box).toBeFocused();
	await waitForAnimations(search);
	const { violations } = await new AxeBuilder({ page })
		.include('[role="dialog"]')
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
		.analyze();
	expect(violations).toEqual([]);

	await box.fill("traffic");
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(new RegExp(`/${slug}/traffic$`));
	await expect(search).toHaveCount(0);

	await page.keyboard.press("Control+k");
	await box.fill("example.com");
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(new RegExp(`/${slug}/findings\\?.*q=example\\.com`));

	await page.keyboard.press("Control+k");
	await expect(box).toBeFocused();
	await page.keyboard.press("Control+k");
	await expect(search).toHaveCount(0);
});

test("on a phone the search opens from the top bar, and its last entry can be pressed", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 560 });
	const { slug } = await startWorkspace(page);
	await waitForHydration(page);
	// The closed menu holds the other one, which nobody can reach.
	await page.getByRole("button", { name: "Search", exact: true }).click();
	const search = page.getByRole("dialog", { name: "Search" });
	const last = search.getByRole("option").last();
	await last.scrollIntoViewIfNeeded();
	await expect(last).toBeInViewport({ ratio: 1 });
	await last.click();
	await expect(page).toHaveURL(new RegExp(`/${slug}/settings/members`));
});
