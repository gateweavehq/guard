import { z } from "zod";
import { isDomainName, MAX_NOTE_LENGTH } from "./sign-up-allow";

// The server reads the owner's sign-up list with these. They live apart from sign-up-allow.ts,
// which the pages import, so that zod stays out of the browser.

const address = z.email().max(254);

const ASK = "Enter an email address such as ada@example.com, or a domain such as @example.com.";

/**
 * One line of the list: an address, or `@` and a domain, in lowercase. A domain covers addresses at
 * exactly that domain and not its subdomains.
 */
export const signUpEntry = z
	.string(ASK)
	.trim()
	.toLowerCase()
	.refine(
		(entry) =>
			entry.startsWith("@") ? isDomainName(entry.slice(1)) : address.safeParse(entry).success,
		ASK,
	);

/** The owner's own words about an entry. Blank counts as none. */
export const signUpNote = z
	.string()
	.trim()
	.max(MAX_NOTE_LENGTH, `Keep the note to ${MAX_NOTE_LENGTH} characters.`)
	.transform((note) => note || null)
	.nullish()
	.transform((note) => note ?? null);
