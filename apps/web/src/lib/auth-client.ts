import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import type { BetterAuthClientPlugin } from "better-auth/client";
import { organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import type { confirmAddress } from "#/server/auth/confirm-address";

/** The address confirmation plugin's endpoints, typed from the server plugin (a type-only import). */
const confirmAddressClient = () =>
	({
		id: "confirm-address",
		$InferServerPlugin: {} as ReturnType<typeof confirmAddress>,
	}) satisfies BetterAuthClientPlugin;

export const authClient = createAuthClient({
	// oauthProviderClient carries an assistant's pending authorization through sign-in and consent.
	plugins: [organizationClient(), oauthProviderClient(), confirmAddressClient()],
});

/**
 * Whether this page is a step of an assistant's authorization (an MCP client signing in). Such pages
 * carry the signed authorization request in their query, and Better Auth decides where to go next.
 */
export function inAuthorizationFlow(search: string): boolean {
	return new URLSearchParams(search).has("sig");
}
