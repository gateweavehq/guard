import { mcp } from "@better-auth/mcp";
import type { BetterAuthRateLimitOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { jwt, organization } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { and, eq } from "drizzle-orm";
import { invitationLink } from "../../lib/invitation-link";
import { slugProblem } from "../../lib/slug";
import { holdsWebAddress } from "../../lib/web-address";
import type { Database } from "../db";
import { schema } from "../db";
import type { Mailer } from "../email/mailer";
import { invitationEmail, passwordResetEmail, verificationEmail } from "../email/templates";
import { endAllGrants } from "../mcp/grants";
import { changedUserId, tellOfChangedPassword, validName, validRename } from "./account-changes";
import { confirmAddress, confirmationLink } from "./confirm-address";
import { deleteAccount } from "./delete-account";
import {
	deploymentPlugin,
	grantProviderPass,
	mayMakeAccount,
	SIGN_UP_CLOSED,
	spendPass,
} from "./deployment";
import { databaseAdapter } from "./duplicates";
import { invitationStands, withdrawLapsedInvitations } from "./invitation-sender";
import {
	type OidcProvider,
	oidcDatabaseHooks,
	oidcSignIn,
	signsInThroughProvider,
} from "./oidc-sign-in";
import { passwordTries, tellOfSpentTries } from "./password-tries";
import { passwordResetLink } from "./reset-link";
import { endOtherWaysIn } from "./reset-unconfirmed";
import { sessionOf } from "./session-of";

export interface AuthConfig {
	db: Database;
	secret: string;
	baseURL?: string | undefined;
	/**
	 * Marks cookies `Secure` whatever the base URL says. Without a pinned `baseURL`, Better Auth
	 * decides from NODE_ENV, which a Worker never has, and leaves the attribute off.
	 */
	secureCookies?: boolean | undefined;
	github?: { clientId: string; clientSecret: string } | undefined;
	/** An OpenID Connect provider to offer on the sign-in page. */
	oidc?: OidcProvider | undefined;
	/**
	 * URL of the MCP endpoint. Turns Guard into an OAuth server that AI assistants sign in to, with
	 * tokens bound to this URL. It must be canonical, so it needs a pinned `baseURL`.
	 */
	mcpResource?: string | undefined;
	/** Sends email. Without it, password reset is off and invitations are links to share. */
	mailer?: Mailer | undefined;
	/** Keeps work such as sending email going after the response, like `ctx.waitUntil`. */
	runInBackground?: ((work: Promise<unknown>) => void) | undefined;
	/** Where rate limits are counted. This isolate's memory without it. */
	rateLimitStorage?: BetterAuthRateLimitOptions["customStorage"];
	/** Whether someone signed in as this person may offer another password. Unlimited without it. */
	allowPasswordTry?: ((userId: string) => Promise<boolean>) | undefined;
	/** Whether this person may be emailed about those tries running out. Never without it. */
	allowSpentTriesEmail?: ((userId: string) => Promise<boolean>) | undefined;
	/** Whether this person may send another invitation by email today. Unlimited without it. */
	allowInvitationEmail?: ((userId: string) => Promise<boolean>) | undefined;
}

/**
 * Builds the Better Auth instance. Kept free of `cloudflare:workers` imports so the Better Auth
 * CLI can load it to generate the database schema.
 *
 * Workspaces are Better Auth organizations: the plugin owns members, roles and invitations.
 */
export function createAuth(config: AuthConfig) {
	const { mailer } = config;
	const oidcHooks = oidcDatabaseHooks(config.db);

	return betterAuth({
		secret: config.secret,
		baseURL: config.baseURL,
		database: databaseAdapter(config.db),
		telemetry: { enabled: false },
		verification: {
			storeIdentifier: {
				default: "plain",
				overrides: { "reset-password:": "hashed" },
			},
		},
		// Better Auth only turns its limiter on by itself when NODE_ENV is "production", which a
		// Worker never sets. Its built-in rules allow 3 sign-ins per 10 seconds per client. It
		// stays on in local dev too, so what works there works deployed.
		rateLimit: {
			enabled: true,
			...DEFAULT_AUTH_LIMIT,
			customRules: {
				// Each invitation can send an email, so admins get fewer than the default 100 per 10s.
				"/organization/invite-member": { window: 60, max: 20 },
				// Nobody needs more than a few new workspaces a minute.
				"/organization/create": { window: 60, max: 10 },
				// Someone holding a stolen cookie would otherwise have a way to guess at the password.
				"/change-password": { window: 60, max: 5 },
				// Nobody needs to change their name more than a few times a minute.
				"/update-user": { window: 60, max: 10 },
			},
			...(config.rateLimitStorage && { customStorage: config.rateLimitStorage }),
		},
		advanced: {
			// Each query is a trip to the database's one primary from wherever the Worker runs, about
			// 240 ms from Tokyo. This reads a session and its person in one.
			database: { joins: true },
			ipAddress: {
				// Cloudflare sets this to the address it saw. Clients can add to X-Forwarded-For,
				// and Better Auth puts every request whose address it cannot trust in one bucket.
				ipAddressHeaders: ["cf-connecting-ip"],
			},
			// Only the attribute: `useSecureCookies` would also rename the cookies to `__Secure-...`,
			// which signs everyone out.
			...(config.secureCookies && { defaultCookieAttributes: { secure: true } }),
			// Email goes out after the response. For password reset this also keeps the response
			// time the same whether or not the account exists.
			...(config.runInBackground && {
				backgroundTasks: { handler: config.runInBackground },
			}),
		},
		emailAndPassword: {
			enabled: true,
			// A reset is how someone takes an account back, so it ends every other session. That includes
			// the kind `docs/self-hosting.md` says to make by hand on a server with no email.
			revokeSessionsOnPasswordReset: true,
			// Connected assistants hold access of their own, which ends with the sessions.
			onPasswordReset: async ({ user }) => {
				await endAllGrants(config.db, user.id);
				// Without email no address is ever confirmed, so there this would say nothing.
				if (mailer && !user.emailVerified) await endOtherWaysIn(config.db, user.id);
			},
			...(mailer && {
				sendResetPassword: async ({ user, url }) => {
					await mailer.send({
						to: user.email,
						...passwordResetEmail({ url: passwordResetLink(url) }),
					});
				},
			}),
		},
		socialProviders: config.github ? { github: config.github } : {},
		session: {
			additionalFields: {
				/** The provider's session this one came from, which its logout tokens name. */
				oidcSid: { type: "string", required: false, input: false, returned: false, index: true },
			},
		},
		databaseHooks: {
			user: {
				create: {
					// Every way an account is made comes through here, so this is where a closed server
					// refuses, and the trigger `user_needs_a_way_in` holds it if something skips this.
					before: async (user, context) => {
						const viaProvider = signsInThroughProvider(context);
						if (!(await mayMakeAccount(config.db, user.email, { viaProvider }))) {
							throw APIError.from("FORBIDDEN", SIGN_UP_CLOSED);
						}
						// The trigger cannot tell where an account comes from, so with trust on it wants this.
						if (viaProvider) await grantProviderPass(config.db, user.email);
						// A picture is fetched by the browser of everyone in someone's workspaces, so whoever
						// chooses its address learns who is looking and from where. The form sends none.
						return context?.path === "/sign-up/email" ? { data: { image: null } } : undefined;
					},
					after: async (user) => spendPass(config.db, user.email),
				},
			},
			account: oidcHooks.account,
			session: { create: oidcHooks.session.create, delete: oidcHooks.session.delete },
		},
		disabledPaths: [
			// The JWT plugin's session-to-token exchange. Assistants get tokens through OAuth instead.
			"/token",
			// Returns every pending invitation to any member, ids included (see the hook below).
			// The app does not use it.
			"/organization/get-full-organization",
			// The rest are offered to any session, and the app does not use them. A cookie may be stolen.
			// Takes a password away on a recent session alone, and deleting an account then asks for
			// none. Gateweave ID keeps it, and asks for the password there; see its passwordRemoval.
			"/unlink-account",
			// Say whether a password is right, faster than deleting an account lets anyone guess.
			"/verify-password",
			// An account keeps none of a provider's tokens, so these have nothing to give.
			"/get-access-token",
			"/refresh-token",
			"/account-info",
			"/list-accounts",
			// Hands over the tokens of someone's sessions.
			"/list-sessions",
			// Adds another way into the account, on a session alone. No page offers it, and signing in
			// links an account by itself where that is safe.
			"/link-social",
			// Assistants register themselves, and no page manages what they registered or were granted.
			"/oauth2/create-client",
			"/oauth2/get-client",
			"/oauth2/get-clients",
			"/oauth2/update-client",
			"/oauth2/delete-client",
			"/oauth2/client/rotate-keys",
			"/oauth2/client/rotate-secret",
			"/oauth2/get-consent",
			"/oauth2/get-consents",
			"/oauth2/update-consent",
			"/oauth2/delete-consent",
		],
		emailVerification: mailer && {
			sendVerificationEmail: async ({ user, url }) => {
				await mailer.send({
					to: user.email,
					...verificationEmail({ url: confirmationLink(url) }),
				});
			},
			sendOnSignUp: true,
			expiresIn: VERIFICATION_LIFETIME_SECONDS,
		},
		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				if (ctx.path === "/update-user") return { context: { body: validRename(ctx.body) } };
				if (ctx.path === "/sign-up/email") {
					// Before Better Auth looks for an account with the address, which would tell someone
					// on a closed server which addresses have one.
					const address: unknown = ctx.body?.email;
					if (typeof address === "string" && !(await mayMakeAccount(config.db, address))) {
						throw APIError.from("FORBIDDEN", SIGN_UP_CLOSED);
					}
					return { context: { body: { name: validName(ctx.body?.name) } } };
				}
				// Whoever knew the old password may be why it is changing, and may be the one asking.
				if (ctx.path === "/change-password") {
					return { context: { body: { revokeOtherSessions: true } } };
				}
				if (ctx.path === "/organization/invite-member") {
					const session = await sessionOf(ctx);
					const organizationId: unknown =
						ctx.body?.organizationId ?? session?.session.activeOrganizationId;
					const email: unknown = ctx.body?.email;
					if (!session || typeof organizationId !== "string" || typeof email !== "string") return;
					const role = await roleIn(config.db, organizationId, session.user.id);
					// Only for someone who may invite; anyone else is refused by the route itself.
					if (role && canInvite(role)) {
						await withdrawLapsedInvitations(config.db, organizationId, email);
					}
					return;
				}
				if (ctx.path !== "/organization/list-invitations") return;
				// Better Auth lets every member list invitations. Where accounts cannot verify their
				// email (a server without email), an invitation's id is enough to accept it with a
				// new account under the invited address, so only those who can invite see the ids.
				const session = await sessionOf(ctx);
				const organizationId: unknown =
					ctx.query?.organizationId ?? session?.session.activeOrganizationId;
				if (!session || typeof organizationId !== "string") return;
				const role = await roleIn(config.db, organizationId, session.user.id);
				if (role && !canInvite(role)) {
					throw new APIError("FORBIDDEN", { message: "Only admins can see invitations" });
				}
			}),
			after: createAuthMiddleware(async (ctx) => {
				// Everywhere means the connected assistants too. Ending one session leaves them be.
				if (ctx.path === "/revoke-sessions") {
					const signedOut = ctx.context.session?.user.id;
					if (signedOut) await endAllGrants(config.db, signedOut);
					return;
				}
				if (ctx.path !== "/change-password") return;
				// The email first: the password has changed whatever happens next.
				await ctx.context.runInBackgroundOrAwait(
					tellOfChangedPassword(ctx.context.returned, mailer),
				);
				const userId = changedUserId(ctx.context.returned);
				if (userId) await endAllGrants(config.db, userId);
			}),
		},
		plugins: [
			...(config.allowPasswordTry
				? [
						passwordTries(config.allowPasswordTry, (person) =>
							tellOfSpentTries(person, mailer, config.allowSpentTriesEmail),
						),
					]
				: []),
			organization({
				invitationExpiresIn: INVITATION_LIFETIME_SECONDS,
				// Proving the invited address is what makes an invitation safe to hold: without it,
				// anyone with the link can sign up under that address and join. Servers without
				// email cannot verify anyone, so there the list-invitations hook above guards the ids.
				requireEmailVerificationOnInvitation: Boolean(mailer),
				...(mailer && {
					sendInvitationEmail: async (
						{ id, email, organization, inviter, invitation },
						request,
					) => {
						// Invitations carry text the inviter chose to any address, from our domain. Only
						// people who proved they own their address send them, and only so many a day;
						// everyone else shares the link by hand, as before.
						if (!inviter.user.emailVerified) return;
						const origin = appOrigin(config.baseURL, request);
						if (!origin) return;
						// Counted as each email goes out: sending one again adds no row, and rows go
						// with their workspace.
						if (
							config.allowInvitationEmail &&
							!(await config.allowInvitationEmail(inviter.user.id))
						) {
							console.warn("auth: invitation email skipped, daily limit reached");
							return;
						}
						await mailer.send({
							to: email,
							...invitationEmail({
								inviter: { name: inviter.user.name, email: inviter.user.email },
								workspace: organization.name,
								url: invitationLink(origin, id),
								expiresAt: new Date(invitation.expiresAt).getTime(),
							}),
						});
					},
				}),
				organizationHooks: {
					beforeCreateOrganization: async ({ organization }) => {
						assertSlug(organization.slug ?? "");
						assertWorkspaceName(organization.name);
					},
					beforeCreateInvitation: async ({ invitation }) => {
						assertOneRole(invitation.role);
					},
					beforeUpdateMemberRole: async ({ newRole }) => {
						assertOneRole(newRole);
					},
					beforeAcceptInvitation: async ({ invitation }) => {
						if (!(await invitationStands(config.db, invitation.id))) {
							throw APIError.from("BAD_REQUEST", INVITATION_LAPSED);
						}
					},
					beforeUpdateOrganization: async ({ organization }) => {
						if (organization.slug) assertSlug(organization.slug);
						assertWorkspaceName(organization.name);
					},
					// The plugin deletes the members first, which the owner trigger would refuse. With the
					// workspace gone they follow by cascade, and the plugin finds nothing left to delete.
					beforeDeleteOrganization: async ({ organization }) => {
						await config.db
							.delete(schema.organization)
							.where(eq(schema.organization.id, organization.id))
							.run();
					},
				},
			}),
			confirmAddress(),
			deleteAccount({
				db: config.db,
				mailer,
			}),
			deploymentPlugin({ db: config.db, hasProvider: Boolean(config.oidc) }),
			...(config.oidc ? oidcSignIn(config.db, config.oidc) : []),
			...(config.mcpResource
				? [
						// Signs access tokens; the MCP endpoint verifies them against its JWKS. Sessions
						// are not turned into JWTs: tokens come only from the OAuth flow.
						jwt({ disableSettingJwtHeader: true }),
						mcp({
							resource: config.mcpResource,
							loginPage: "/login",
							consentPage: "/oauth/consent",
							scopes: ["openid", "profile", "email", "offline_access", MCP_SCOPE],
							// MCP clients register themselves. Anyone can register a client, so the
							// consent page names where the grant will go, and consent is never skipped.
							allowDynamicClientRegistration: true,
							allowUnauthenticatedClientRegistration: true,
							// Some clients leave out application_type; infer it from the redirect URIs.
							clientRegistrationDefaultApplicationType: "infer",
						}),
					]
				: []),
			// Must stay last: forwards Set-Cookie headers from server-side auth calls.
			tanstackStartCookies(),
		],
	});
}

export type Auth = ReturnType<typeof createAuth>;

/** What a client may send to an auth path that has no rule of its own: Better Auth's default. */
export const DEFAULT_AUTH_LIMIT = { window: 10, max: 100 };

/** Lets an assistant act as the person who approved it: read findings, dismiss them, scan. */
export const MCP_SCOPE = "guard";

export const INVITATION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;

/** How long an emailed verification link works. */
export const VERIFICATION_LIFETIME_SECONDS = 24 * 60 * 60;

const INVITATION_LAPSED = {
	code: "INVITATION_LAPSED",
	message: "This invitation no longer works. Ask a workspace admin for a new one.",
};

/** This person's role in the workspace, if they are in it. */
async function roleIn(db: Database, organizationId: string, userId: string) {
	const membership = await db
		.select({ role: schema.member.role })
		.from(schema.member)
		.where(and(eq(schema.member.organizationId, organizationId), eq(schema.member.userId, userId)))
		.get();
	return membership?.role;
}

/** Owners and admins can invite, matching Better Auth's default access control. */
function canInvite(role: string) {
	return role.split(",").some((r) => r.trim() === "owner" || r.trim() === "admin");
}

/** Where links in email point: the pinned base URL, or the host the request came to. */
function appOrigin(baseURL: string | undefined, request: Request | undefined) {
	if (baseURL) return new URL(baseURL).origin;
	return request ? new URL(request.url).origin : undefined;
}

/**
 * Better Auth takes several roles at once and stores them as one list. The database queries here
 * name one role, so a list is refused where it would be written.
 */
function assertOneRole(role: string) {
	if (role.includes(",")) {
		throw new APIError("BAD_REQUEST", { message: "Give one role at a time." });
	}
}

/** A workspace's name goes into invitation emails. */
function assertWorkspaceName(name: string | undefined) {
	if (name && holdsWebAddress(name)) {
		throw new APIError("BAD_REQUEST", {
			message: "A workspace name cannot contain a web address.",
		});
	}
}

/** Workspace slugs are URL segments, so they must not collide with app routes. */
function assertSlug(slug: string) {
	const problem = slugProblem(slug);
	if (problem) throw new APIError("BAD_REQUEST", { message: problem });
}
