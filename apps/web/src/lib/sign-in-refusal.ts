const DIFFERENT_SIGN_IN =
	"This address already belongs to an account here with another sign-in. Sign in the way you did before";

const REFUSALS: Record<string, string> = {
	access_denied: "You chose not to sign in that way.",
	account_not_linked:
		"This address already has an account here, and we could not confirm it is yours. Sign in with your password. If you have not verified the address yet, do that first.",
	// Mostly an address whose account already holds another of the provider's accounts.
	unable_to_link_account: `${DIFFERENT_SIGN_IN}, or ask whoever runs this server.`,
	email_not_found: "We were not given an email address for you, and an account needs one.",
};

/**
 * What to tell someone whose sign-in through GitHub or another provider came back with this code.
 * Only ever words of ours, and never the `error_description` beside it: anyone can make a link, and
 * it would put their text on the sign-in page.
 */
export function signInRefusal(code: string | undefined, hasContact = false): string | null {
	if (!code) return null;
	if (hasContact && code === "SIGN_UP_CLOSED")
		return "This server takes new accounts by invitation.";
	if (hasContact && code === "unable_to_link_account") {
		return `${DIFFERENT_SIGN_IN}.`;
	}
	return Object.hasOwn(REFUSALS, code)
		? (REFUSALS[code] ?? null)
		: "That way of signing in did not work. Try again, or use your password.";
}
