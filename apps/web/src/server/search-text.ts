/**
 * Text as a search reads it, without case or marks, so "cicek" finds "Çiçek". The same reading as
 * Ctrl K's own. Done in JavaScript: SQLite's lower() leaves "Ç" and "İ" as they are.
 */
const fold = (text: string) =>
	text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ı", "i");

/** Whether each word typed is in one of these texts, in any order. */
export function holdsWords(search: string, texts: readonly string[]): boolean {
	const held = texts.map(fold);
	return fold(search)
		.split(/\s+/)
		.every((word) => held.some((text) => text.includes(word)));
}
