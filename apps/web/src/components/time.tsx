import { useHydrated } from "@tanstack/react-router";
import { formatDateTime, formatRelative, formatShortDate } from "#/lib/dates";

// Every time a page shows goes through these. The server does not know the reader's time zone, so
// its page says the time in UTC, and the browser's first render says the same. A first render with
// other words makes React throw the server's page away. Right after it, the reader's own time stands
// there. `time.test.ts` keeps the formats out of the other components.

interface Shown {
	at: number;
	/** The text around the time. */
	words?: (when: string) => string;
}

const alone = (when: string) => when;

/** "Oct 27, 2026, 5:31 PM", as the reader's clock says it. */
function useReadersTime(at: number): string {
	return useHydrated() ? formatDateTime(at) : `${formatDateTime(at, "UTC")} UTC`;
}

/** "Oct 27, 2026, 5:31 PM". */
export function DateTime({ at, words = alone }: Shown) {
	return <time dateTime={new Date(at).toISOString()}>{words(useReadersTime(at))}</time>;
}

/** "Oct 27", with the time itself as a tooltip. */
export function ShortDate({ at, words = alone }: Shown) {
	const hydrated = useHydrated();
	return (
		<time dateTime={new Date(at).toISOString()} title={useReadersTime(at)}>
			{words(formatShortDate(at, hydrated ? undefined : "UTC"))}
		</time>
	);
}

/** "3 days ago", with the time itself as a tooltip. */
export function RelativeTime({ at, words = alone }: Shown) {
	const hydrated = useHydrated();
	const title = useReadersTime(at);
	return (
		// "just now" can have become "1 minute ago" on the way here. React then keeps the server's words,
		// so a new element takes its place after the first render.
		<time
			key={String(hydrated)}
			dateTime={new Date(at).toISOString()}
			title={title}
			suppressHydrationWarning
		>
			{words(formatRelative(at, Date.now(), hydrated ? undefined : "UTC"))}
		</time>
	);
}
