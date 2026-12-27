// Numbers are written in the page's language, as dates are (`dates.ts`): with the reader's own,
// the server wrote "1,234" and a German browser "1.234", and React threw the server's page away.
const number = new Intl.NumberFormat("en");

/** "1,234". */
export function formatNumber(value: number): string {
	return number.format(value);
}
