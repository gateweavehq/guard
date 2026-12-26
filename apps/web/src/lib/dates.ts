// Dates are written in the language of the page around them, which is English, not the browser's:
// with the browser's locale a German reader saw "Last scan vor 17 Stunden". The server renders with
// its own locale too, so one fixed language also keeps the server's page and the browser's alike.
// A translation of the UI changes this with the words.
const UI_LOCALE = "en";

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
	["year", 365 * 24 * 60 * 60 * 1000],
	["month", 30 * 24 * 60 * 60 * 1000],
	["week", 7 * 24 * 60 * 60 * 1000],
	["day", 24 * 60 * 60 * 1000],
	["hour", 60 * 60 * 1000],
	["minute", 60 * 1000],
];

const relative = new Intl.RelativeTimeFormat(UI_LOCALE, { numeric: "auto" });

/** "3 days ago", "yesterday", "just now". */
export function formatRelative(time: number, now = Date.now()): string {
	const elapsed = time - now;
	for (const [unit, size] of UNITS) {
		if (Math.abs(elapsed) >= size) return relative.format(Math.round(elapsed / size), unit);
	}
	return "just now";
}

/** "Oct 27", in the reader's time zone unless another one is given. */
export function formatShortDate(time: number, timeZone?: string): string {
	return new Intl.DateTimeFormat(UI_LOCALE, { month: "short", day: "numeric", timeZone }).format(
		time,
	);
}

const utcDay = new Intl.DateTimeFormat(UI_LOCALE, {
	month: "short",
	day: "numeric",
	timeZone: "UTC",
});

/** "Oct 27" for a UTC day written `YYYY-MM-DD`, in UTC so the label is the day Guard counted. */
export function formatUtcDay(day: string): string {
	return utcDay.format(Date.parse(`${day}T00:00:00Z`));
}

/** "Oct 27, 2026, 5:31 PM", in the reader's time zone unless another one is given. */
export function formatDateTime(time: number, timeZone?: string): string {
	return new Intl.DateTimeFormat(UI_LOCALE, {
		dateStyle: "medium",
		timeStyle: "short",
		timeZone,
	}).format(time);
}
