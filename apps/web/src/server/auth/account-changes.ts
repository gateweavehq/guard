import { APIError } from "better-auth/api";
import * as v from "valibot";
import { holdsWebAddress } from "../../lib/web-address";
import type { Mailer } from "../email/mailer";
import { passwordChangedEmail } from "../email/templates";

// The account page changes a name and a password through Better Auth's own routes, and what stands
// behind each may be a stolen cookie. See "Changing a name or password" in docs/architecture.md.

const name = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100));

const INVALID_NAME = {
	code: "INVALID_NAME",
	message: "Enter a name of at most 100 characters.",
};

const NAME_WITH_ADDRESS = {
	code: "NAME_HAS_ADDRESS",
	message: "A name cannot contain a web address.",
};

/** Names go into invitation emails, so none is taken with an address in it. */
function withoutAddress(value: string): string {
	if (holdsWebAddress(value)) throw APIError.from("BAD_REQUEST", NAME_WITH_ADDRESS);
	return value;
}

/** A name as Guard keeps it. Refuses one nobody could show beside what they do. */
export function validName(value: unknown): string {
	const parsed = v.safeParse(name, value);
	if (!parsed.success) throw APIError.from("BAD_REQUEST", INVALID_NAME);
	return withoutAddress(parsed.output);
}

const rename = v.strictObject({ name });

/**
 * What `/update-user` may do. It would also set a picture, whose address everyone in someone's
 * workspaces fetches, so whoever chose it would learn who is looking and from where.
 */
export function validRename(body: unknown): { name: string } {
	const parsed = v.safeParse(rename, body);
	if (!parsed.success) throw APIError.from("BAD_REQUEST", INVALID_NAME);
	withoutAddress(parsed.output.name);
	return parsed.output;
}

/** What `/change-password` answers with once it has worked, and an error is not. */
const passwordChanged = v.object({ user: v.object({ id: v.string(), email: v.string() }) });

/** Whose password `/change-password` has just changed, or nothing when it did not. */
export function changedUserId(returned: unknown): string | undefined {
	const changed = v.safeParse(passwordChanged, returned);
	return changed.success ? changed.output.user.id : undefined;
}

/**
 * Emails the person about a password that has just changed, which may be the first they hear of
 * someone else holding it. Resolves either way: the password has changed by now, so a failed email
 * must not say otherwise.
 */
export async function tellOfChangedPassword(returned: unknown, mailer: Mailer | undefined) {
	const changed = v.safeParse(passwordChanged, returned);
	if (!changed.success || !mailer) return;
	const { email } = changed.output.user;
	await mailer
		.send({ to: email, ...passwordChangedEmail({ email }, mailer.notice) })
		.catch((error: unknown) => {
			const kind = error instanceof Error ? error.name : "unknown";
			console.warn(`could not send the email about a changed password: ${kind}`);
		});
}
