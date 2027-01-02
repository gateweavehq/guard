import { expect, test } from "./fixtures";
import { waitForHydration } from "./helpers";

// The reset page's link handling, in a real browser: only a browser reads the fragment, and only
// it can switch links while a submission is in flight.

test("a reset visit without a token becomes an invalid link", async ({ page }) => {
	await page.goto("/reset-password");
	await waitForHydration(page);
	await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
});

test("a reset response for a replaced token does not end the new link", async ({ page }) => {
	const posts: unknown[] = [];
	let releaseFirst!: () => void;
	const firstAnswered = new Promise<void>((resolve) => {
		releaseFirst = resolve;
	});
	await page.route("**/api/auth/reset-password", async (route) => {
		const body = route.request().postDataJSON();
		posts.push(body);
		if (body.token === "replaced-fragment-token") await firstAnswered;
		await route.fulfill(
			body.token === "replaced-fragment-token"
				? {
						status: 400,
						contentType: "application/json",
						body: JSON.stringify({ code: "INVALID_TOKEN", message: "Invalid token" }),
					}
				: { status: 200, contentType: "application/json", body: "{}" },
		);
	});

	await page.goto("/reset-password#replaced-fragment-token");
	await waitForHydration(page);
	await page.getByLabel("New password", { exact: true }).fill("a-new-password");
	await page.getByLabel("Repeat it").fill("a-new-password");
	await page.getByRole("button", { name: "Change password" }).click();
	await expect.poll(() => posts.length).toBe(1);

	await page.evaluate(() => {
		window.location.hash = "fresh-fragment-token";
	});
	const firstResponse = page.waitForResponse("**/api/auth/reset-password");
	releaseFirst();
	await firstResponse;

	// The held error belongs to the replaced link; the new link stays a form, with empty fields.
	await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
	await expect(page.getByLabel("New password", { exact: true })).toHaveValue("");
	await expect(page.getByLabel("Repeat it")).toHaveValue("");
	await page.getByLabel("New password", { exact: true }).fill("another-new-password");
	await page.getByLabel("Repeat it").fill("another-new-password");
	await page.getByRole("button", { name: "Change password" }).click();

	await expect.poll(() => posts.length).toBe(2);
	expect(posts[1]).toMatchObject({ token: "fresh-fragment-token" });
	await expect(page.getByRole("heading", { name: "Password changed" })).toBeVisible();
});

test("a reset success for a replaced token does not complete the new link", async ({ page }) => {
	const posts: unknown[] = [];
	let releaseFirst!: () => void;
	const firstAnswered = new Promise<void>((resolve) => {
		releaseFirst = resolve;
	});
	await page.route("**/api/auth/reset-password", async (route) => {
		const body = route.request().postDataJSON();
		posts.push(body);
		if (body.token === "replaced-success-token") await firstAnswered;
		await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
	});

	await page.goto("/reset-password#replaced-success-token");
	await waitForHydration(page);
	await page.getByLabel("New password", { exact: true }).fill("a-new-password");
	await page.getByLabel("Repeat it").fill("a-new-password");
	await page.getByRole("button", { name: "Change password" }).click();
	await expect.poll(() => posts.length).toBe(1);

	await page.evaluate(() => {
		window.location.hash = "fresh-fragment-token";
	});
	const firstResponse = page.waitForResponse("**/api/auth/reset-password");
	releaseFirst();
	await firstResponse;

	// The held success belongs to the replaced link; the new link must not inherit it.
	await expect(page.getByRole("heading", { name: "Password changed" })).not.toBeVisible();
	await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
});

test("the reset form submits the fragment the browser shows at submission time", async ({
	page,
}) => {
	const posts: unknown[] = [];
	await page.route("**/api/auth/reset-password", async (route) => {
		posts.push(route.request().postDataJSON());
		await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
	});

	await page.goto("/reset-password#older-fragment-token");
	await waitForHydration(page);
	await page.getByLabel("New password", { exact: true }).fill("a-new-password");
	await page.getByLabel("Repeat it").fill("a-new-password");

	// The fragment moves on and the form is sent in the same task: neither the hashchange
	// listener nor React has run yet, so only a live read can name the new link.
	await page.evaluate(() => {
		window.location.hash = "submitted-fragment-token";
		(document.querySelector("form") as HTMLFormElement | null)?.requestSubmit();
	});

	await expect.poll(() => posts.length).toBe(1);
	expect(posts[0]).toMatchObject({ token: "submitted-fragment-token" });
});

test("a reset submit with no token left keeps the form usable", async ({ page }) => {
	const posts: unknown[] = [];
	await page.route("**/api/auth/reset-password", async (route) => {
		posts.push(route.request().postDataJSON());
		await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
	});

	await page.goto("/reset-password#dropped-fragment-token");
	await waitForHydration(page);
	await page.getByLabel("New password", { exact: true }).fill("a-new-password");
	await page.getByLabel("Repeat it").fill("a-new-password");

	// The fragment is dropped without a hashchange, so the page still shows the form, but
	// there is nothing left to submit: no fragment, no query token.
	await page.evaluate(() => {
		window.history.replaceState(null, "", window.location.pathname);
	});
	await page.getByRole("button", { name: "Change password" }).click();

	// Nothing was sent, and the early return left nothing locked.
	await expect(page.getByRole("button", { name: "Change password" })).toBeEnabled();
	await page.waitForTimeout(500);
	expect(posts).toHaveLength(0);
});

test("a legacy reset link still submits its query token", async ({ page }) => {
	const posts: unknown[] = [];
	await page.route("**/api/auth/reset-password", async (route) => {
		posts.push(route.request().postDataJSON());
		await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
	});

	await page.goto("/reset-password?token=legacy-query-token");
	await waitForHydration(page);
	await page.getByLabel("New password", { exact: true }).fill("a-new-password");
	await page.getByLabel("Repeat it").fill("a-new-password");
	await page.getByRole("button", { name: "Change password" }).click();

	await expect.poll(() => posts.length).toBe(1);
	expect(posts[0]).toMatchObject({ token: "legacy-query-token" });
});

// The link in a verification email. The server under test sends no email, so the answers are made up
// here; the real ones are in test/verify-email.test.ts.
test("opening a verification link asks for the password, and only the button confirms", async ({
	page,
}) => {
	const presses: unknown[] = [];
	const urls: string[] = [];
	page.on("request", (request) => urls.push(request.url()));
	const press = page.waitForRequest("**/api/auth/confirm-address");
	await page.route("**/api/auth/confirm-address/link", (route) =>
		route.fulfill({
			json: { email: "ada@example.com", confirmed: false, signedIn: false, hasPassword: true },
		}),
	);
	await page.route("**/api/auth/confirm-address", async (route) => {
		const body = route.request().postDataJSON();
		presses.push(body);
		await route.fulfill(
			body.password === "the-right-password"
				? { json: { confirmed: true, signedIn: false } }
				: {
						status: 400,
						json: { code: "INVALID_PASSWORD", message: "That password is not right." },
					},
		);
	});

	await page.goto("/verify-email?callbackURL=%2Finvite#a-signed-token");
	await waitForHydration(page);
	await expect(page.getByText("ada@example.com")).toBeVisible();
	await expect(page.getByRole("link", { name: "reset its password" })).toBeVisible();
	expect(presses).toEqual([]);

	const confirm = page.getByRole("button", { name: "Confirm my address" });
	await page.getByLabel("Password").fill("not-that-password");
	await confirm.click();
	await expect(page.getByRole("alert")).toHaveText("That password is not right.");
	// The page sends no referrer, and its press must still say where it comes from.
	expect((await (await press).allHeaders()).origin).toBe(new URL(page.url()).origin);
	await page.getByLabel("Password").fill("the-right-password");
	await confirm.click();
	await expect(page).toHaveURL((url) => url.pathname === "/login");
	expect(new URL(page.url()).searchParams.get("redirect")).toBe("/invite");
	await expect(page.getByLabel("Email")).toHaveValue("ada@example.com");
	expect(presses).toEqual([
		{ token: "a-signed-token", password: "not-that-password" },
		{ token: "a-signed-token", password: "the-right-password" },
	]);
	expect(urls.some((url) => url.includes("a-signed-token"))).toBe(false);
});

test("a verification link that no longer works says so, and offers signing in", async ({
	page,
}) => {
	await page.goto("/verify-email#not-a-token");
	await waitForHydration(page);
	await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
	await page.getByRole("link", { name: "Sign in" }).click();
	await expect(page).toHaveURL((url) => url.pathname === "/login");
	expect(new URL(page.url()).searchParams.get("redirect")).toBe("/verify-email");
});

test("signing in without a connection says so, and the button works again", async ({ page }) => {
	await page.goto("/login");
	await waitForHydration(page);
	await page.route("**/api/auth/sign-in/email", (route) => route.abort("internetdisconnected"));
	await page.getByLabel("Email").fill("ada@example.test");
	await page.getByLabel("Password", { exact: true }).fill("a-long-password");
	const button = page.getByRole("button", { name: "Sign in", exact: true });
	await button.click();
	await expect(page.getByText("Guard could not be reached.")).toBeVisible();
	await expect(button).toBeEnabled();
});
