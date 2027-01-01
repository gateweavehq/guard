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

/** The calendar date of `time` in a zone, as the number of days since 1970-01-01. */
function calendarDay(time: number, timeZone?: string): number {
	const parts = new Intl.DateTimeFormat(UI_LOCALE, {
		year: "numeric",
		month: "numeric",
		day: "numeric",
		timeZone,
	}).formatToParts(time);
	const part = (type: Intl.DateTimeFormatPartTypes) =>
		Number(parts.find((one) => one.type === type)?.value);
	return Date.UTC(part("year"), part("month") - 1, part("day")) / (24 * 60 * 60 * 1000);
}

/**
 * "3 days ago", "yesterday", "just now". Days are calendar days in the reader's time zone unless
 * another one is given, so "tomorrow" is the next date, however many hours away it is.
 */
export function formatRelative(time: number, now = Date.now(), timeZone?: string): string {
	const elapsed = time - now;
	for (const [unit, size] of UNITS) {
		if (Math.abs(elapsed) < size) continue;
		const count =
			unit === "day"
				? calendarDay(time, timeZone) - calendarDay(now, timeZone)
				: Math.round(elapsed / size);
		return relative.format(count, unit);
	}
	return "just now";
}

/**
 * "Oct 27", or "Oct 27, 2025" outside the current year, in the reader's time zone unless another one
 * is given.
 */
export function formatShortDate(time: number, timeZone?: string, now = Date.now()): string {
	const year = new Intl.DateTimeFormat(UI_LOCALE, { year: "numeric", timeZone });
	return new Intl.DateTimeFormat(UI_LOCALE, {
		month: "short",
		day: "numeric",
		year: year.format(time) === year.format(now) ? undefined : "numeric",
		timeZone,
	}).format(time);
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
