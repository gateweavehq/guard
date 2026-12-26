import { expect, type Locator, type Page } from "@playwright/test";

/** Focus can arrive while a dialog's text still blends with the backdrop. */
export async function waitForAnimations(surface: Locator): Promise<void> {
	await surface.evaluate(async (element) => {
		const animations = element.getAnimations({ subtree: true });
		await Promise.all(animations.map((animation) => animation.finished));
	});
}

/**
 * Waits until React has taken over a server-rendered page. Before that, a click on a submit
 * button is a plain form submission that reloads the page and throws away what was typed.
 */
export async function waitForHydration(page: Page): Promise<void> {
	await page.waitForFunction(() => {
		const main = document.querySelector("main");
		return Boolean(main && Object.keys(main).some((key) => key.startsWith("__reactProps")));
	});
}

export interface Person {
	name: string;
	email: string;
	password: string;
}

export function person(prefix: string): Person {
	const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	return {
		name: `${prefix} ${id}`,
		email: `${prefix}-${id}@example.com`,
		password: `password-${id}`,
	};
}

export async function signUp(page: Page, person: Person): Promise<void> {
	await page.goto("/login?mode=sign-up");
	await waitForHydration(page);
	await page.getByLabel("Name").fill(person.name);
	await page.getByLabel("Email").fill(person.email);
	await page.getByLabel("Password").fill(person.password);
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page.getByRole("heading", { name: "Workspaces" })).toBeVisible();
}

export async function createWorkspace(page: Page, name: string, slug: string): Promise<void> {
	await page.goto("/");
	await waitForHydration(page);
	await page.getByLabel("Name").fill(name);
	await page.getByLabel("URL").fill(slug);
	await page.getByRole("button", { name: "Create workspace" }).click();
	await expect(page).toHaveURL(new RegExp(`/${slug}(/|$)`));
}

/** Signs up and creates a workspace of its own. */
export async function startWorkspace(page: Page): Promise<{ slug: string }> {
	const slug = `ws-${Math.random().toString(36).slice(2, 9)}`;
	await signUp(page, person("owner"));
	await createWorkspace(page, `Workspace ${slug}`, slug);
	return { slug };
}
