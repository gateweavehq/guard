import * as v from "valibot";
import { emailAddress, expected, lengthError } from "./input-validation";
import { isDomainName, MAX_NOTE_LENGTH } from "./sign-up-allow";

// The server reads the owner's sign-up list with these. They live apart from sign-up-allow.ts,
// which the pages import, to keep server input checks out of the browser.

const address = v.pipe(emailAddress, v.maxLength(254, lengthError));

const ASK = "Enter an email address such as ada@example.com, or a domain such as @example.com.";

/**
 * One line of the list: an address, or `@` and a domain, in lowercase. A domain covers addresses at
 * exactly that domain and not its subdomains.
 */
export const signUpEntry = v.pipe(
	v.string(ASK),
	v.trim(),
	v.toLowerCase(),
	v.check(
		(entry) =>
			entry.startsWith("@") ? isDomainName(entry.slice(1)) : v.safeParse(address, entry).success,
		ASK,
	),
);

/** The owner's own words about an entry. Blank counts as none. */
export const signUpNote = v.pipe(
	v.nullish(
		v.pipe(
			v.string(expected("string")),
			v.trim(),
			v.maxLength(MAX_NOTE_LENGTH, `Keep the note to ${MAX_NOTE_LENGTH} characters.`),
			v.transform((note) => note || null),
		),
	),
	v.transform((note) => note ?? null),
);
