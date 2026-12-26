import {
	type Browser,
	type BrowserContext,
	type BrowserContextOptions,
	test as base,
	expect,
} from "@playwright/test";

/**
 * Better Auth limits sign-ups and sign-ins to a few per 10 seconds per client address, and
 * identifies the client by Cloudflare's `cf-connecting-ip` header. Every request in a local run
 * comes from one address, so tests that sign up in parallel would be throttled (429). Each
 * browser context therefore presents itself as a different client, as real people would.
 */
function clientHeaders(): Record<string, string> {
	const octet = () => Math.floor(Math.random() * 256);
	return { "cf-connecting-ip": `10.${octet()}.${octet()}.${1 + (octet() % 254)}` };
}

type ContextOptions = Pick<
	BrowserContextOptions,
	"extraHTTPHeaders" | "storageState" | "viewport" | "locale" | "timezoneId"
>;

/**
 * What React throws when the browser's first render does not match the server's HTML: the errors
 * 418 to 425 of a production build, which names them only by number, or their words in another.
 */
const HYDRATION_ERROR = /Minified React error #(418|419|421|422|423|425)\b|hydrat/i;

// What the pages of the test that runs now did wrong, in every browser it opened. A worker runs one
// test at a time.
export const refused: string[] = [];
export const mismatches: string[] = [];

function watch(context: BrowserContext): void {
	// A CSP refusal can leave a page looking right even though its scripts never ran.
	context.on("console", (message) => {
		if (message.text().includes("Content Security Policy")) refused.push(message.text());
	});
	// A page whose first render in the browser differs from the server's is thrown away and
	// rendered again. A click that lands meanwhile goes to an element that is gone.
	context.on("weberror", (webError) => {
		const { message } = webError.error();
		if (HYDRATION_ERROR.test(message)) mismatches.push(`${webError.page()?.url()}: ${message}`);
	});
}

async function localBrowserContext(
	browser: Browser,
	baseURL: string | undefined,
	options: ContextOptions,
): Promise<BrowserContext> {
	const server = new URL(baseURL ?? "http://127.0.0.1:4762");
	if (server.protocol !== "http:" || server.hostname !== "127.0.0.1") {
		throw new Error("Guard browser tests require a loopback server");
	}
	const context = await browser.newContext({
		...options,
		baseURL: server.origin,
		extraHTTPHeaders: options.extraHTTPHeaders ?? clientHeaders(),
		serviceWorkers: "block",
	});
	try {
		watch(context);
		// Only the exact loopback origin of the test server is reachable.
		await context.route(/./, (route) =>
			new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort(),
		);
		return context;
	} catch (error) {
		await context.close();
		throw error;
	}
}

export async function withLocalBrowserContext(
	browser: Browser,
	baseURL: string | undefined,
	options: ContextOptions,
	use: (context: BrowserContext) => Promise<void>,
): Promise<void> {
	const context = await localBrowserContext(browser, baseURL, options);
	try {
		await use(context);
		expect(refused).toEqual([]);
		expect(mismatches).toEqual([]);
	} finally {
		await context.close();
	}
}

export const test = base.extend({
	// biome-ignore lint/correctness/noEmptyPattern: Playwright needs the pattern to see that no fixture is used
	extraHTTPHeaders: async ({}, use) => {
		await use(clientHeaders());
	},
	context: async (
		{ browser, baseURL, extraHTTPHeaders, storageState, locale, timezoneId },
		use,
	) => {
		refused.length = 0;
		mismatches.length = 0;
		await withLocalBrowserContext(
			browser,
			baseURL,
			{ extraHTTPHeaders, storageState, locale, timezoneId },
			use,
		);
	},
});

export { expect };

/**
 * A second, separate browser: its own storage, cookies and client address. It takes the test's
 * `baseURL`, because it lets through only that origin: with the default instead, a run on a port
 * of its own (`GUARD_E2E_PORT`) refused every request the second browser made.
 */
export function newBrowserContext(
	browser: Browser,
	baseURL: string | undefined,
): Promise<BrowserContext> {
	return localBrowserContext(browser, baseURL, {});
}
