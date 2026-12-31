import { env, waitUntil } from "cloudflare:workers";
import { createDb } from "../db";
import { mailer } from "../email";
import {
	allowInvitationEmail,
	allowPasswordTry,
	allowSpentTriesEmail,
	authRateLimits,
} from "../rate-limit";
import { countedByWhoSentIt } from "../workers-address";
import { createAuth } from "./config";

export const db = createDb(env.DB);

const baseURL = env.BETTER_AUTH_URL || undefined;

/**
 * The MCP endpoint's canonical URL. Assistants' tokens are bound to it, so it exists only when the
 * base URL is pinned rather than inferred from each request.
 */
export const mcpResource = baseURL ? new URL("/mcp", baseURL).href : undefined;

const oidc =
	env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET
		? {
				issuer: env.OIDC_ISSUER,
				clientId: env.OIDC_CLIENT_ID,
				clientSecret: env.OIDC_CLIENT_SECRET,
			}
		: undefined;

let kept: ReturnType<typeof buildAuth> | undefined;

/**
 * The Better Auth instance this isolate keeps, built on first use and kept once its setup has
 * finished. Better Auth starts resolving its context as soon as it is created, and the oauth-provider
 * plugin queries D1 while doing so (it seeds `oauth_resource`). workerd forbids I/O in global scope,
 * so building at module load logs an error on every cold start. It also settles a promise only in the
 * request that made it: kept any earlier, an instance whose request was cancelled during its setup
 * would fail every later one. Until one is ready, each caller gets its own.
 */
export function getAuth() {
	if (kept) return kept;
	const made = buildAuth();
	made.$context.then(
		() => {
			kept ??= made;
		},
		// Whoever uses it is told why its setup failed. The next caller tries again.
		() => {},
	);
	return made;
}

/**
 * Everything from outside reaches Better Auth through here, because its handler counts a request
 * first of all, before anything in it can step in.
 */
export async function handleAuthRequest(request: Request): Promise<Response> {
	return getAuth().handler(await countedByWhoSentIt(request));
}

const PROVIDER_LOGOUT = "/api/auth/backchannel-logout/";

/**
 * Takes a POST for Better Auth. A provider waits only so long for the answer to a logout token, and
 * its giving up would cancel the request, leaving someone signed in to Guard after signing out there.
 * So a logout is seen through once it has arrived, and read first, while the sender is still there.
 */
export async function postToAuth(request: Request): Promise<Response> {
	if (!new URL(request.url).pathname.startsWith(PROVIDER_LOGOUT)) {
		return handleAuthRequest(request);
	}
	const arrived = new Request(request.url, {
		method: "POST",
		headers: request.headers,
		body: await request.arrayBuffer(),
	});
	const answer = handleAuthRequest(arrived);
	waitUntil(answer);
	return answer;
}

function buildAuth() {
	return createAuth({
		db,
		secret: env.BETTER_AUTH_SECRET,
		baseURL,
		// A deployed Worker answers over HTTPS. Local dev has no certificate.
		secureCookies: !baseURL && !import.meta.env.DEV,
		mcpResource,
		github:
			env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
				? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }
				: undefined,
		oidc,
		mailer,
		runInBackground: waitUntil,
		rateLimitStorage: authRateLimits,
		allowPasswordTry,
		allowSpentTriesEmail,
		allowInvitationEmail,
	});
}

export const githubEnabled = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

export const emailEnabled = Boolean(mailer);

/** What the sign-in page calls the OpenID Connect provider, if there is one. */
export const oidcProviderName = oidc ? env.OIDC_PROVIDER_NAME || "single sign-on" : null;
