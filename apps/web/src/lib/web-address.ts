// Names go into invitation emails, and mail programs turn a written address into a link.

/** A scheme, `www.`, a name followed by a dot and an ending, or an IPv4 address. */
const ADDRESS =
	/[a-z][a-z0-9+.-]*:\/\/|\bwww\.|[\p{L}\p{N}]\.(?:xn--[a-z0-9-]{2,}|\p{L}[\p{L}\p{M}]+)|(?:\d{1,3}\.){3}\d{1,3}/iu;

/** Full-width letters, the ideographic full stop and invisible characters read as usual. */
function plain(text: string) {
	return text
		.normalize("NFKC")
		.replace(/\p{Cf}/gu, "")
		.replaceAll("。", ".");
}

/** Whether the text holds something a mail program would show as a web address. */
export function holdsWebAddress(text: string): boolean {
	return ADDRESS.test(plain(text));
}

/**
 * The text as it may be written in an email. One that holds a web address reads the same, with
 * look-alike characters in place of those that make a link.
 */
export function withoutLinks(text: string): string {
	if (!holdsWebAddress(text)) return text;
	return plain(text).replaceAll("//", "\u2044\u2044").replaceAll(".", "\u2024");
}
