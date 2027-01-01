/**
 * Moves the focus to the heading of `section`, or else of the page. For when the control that had
 * it is gone, and the browser would drop the focus to the top with nothing said.
 */
export function focusHeading(section?: Element | null) {
	const heading =
		(section?.isConnected ? section.querySelector<HTMLElement>("h2, h3") : null) ??
		document.querySelector<HTMLElement>("main h1");
	if (!heading) return;
	heading.tabIndex = -1;
	heading.focus({ preventScroll: true });
}

/**
 * After a move to another page, the focus goes to its heading, which says where one is. A page
 * that has put the focus somewhere in itself keeps it.
 */
export function focusNewPage() {
	const main = document.querySelector("main");
	if (main?.contains(document.activeElement) && document.activeElement !== main) return;
	focusHeading();
}
