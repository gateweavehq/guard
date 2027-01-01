import type { AnyRouter } from "@tanstack/react-router";
import { safeRedirect } from "./redirect";

/** Where to bring someone back to after they sign in, and the address to fill in. */
export interface SignInBack {
	redirect?: string;
	email?: string;
}

export function signInAddress({ redirect, email }: SignInBack = {}): string {
	const query = new URLSearchParams();
	const back = safeRedirect(redirect);
	if (back) query.set("redirect", back);
	if (email) query.set("email", email);
	const search = query.toString();
	return search ? `/login?${search}` : "/login";
}

/**
 * Signs out and opens the sign-in page as a new document, so nothing the app holds in memory is
 * carried over. Returns what to say if signing out failed, and then the page stays.
 */
export async function signOutToSignIn(
	signOut: () => Promise<{ error: { message?: string | undefined } | null }>,
	back?: SignInBack,
	open: (address: string) => void = (address) => window.location.assign(address),
): Promise<string | null> {
	const failed = await signOut().then(
		({ error }) => (error ? error.message || "Something went wrong" : null),
		() => "Something went wrong",
	);
	if (!failed) open(signInAddress(back));
	return failed;
}

/** Goes on after a sign-in: every page is loaded for the account that has just signed in. */
export async function openSignedIn(router: AnyRouter, href: string): Promise<void> {
	router.clearCache();
	await router.invalidate();
	await router.navigate({ href });
}
