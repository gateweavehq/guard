import { type RefObject, useCallback, useRef, useState } from "react";
import { focusHeading } from "#/lib/focus";

/**
 * A list read again after a removal can drop the row after its dialog has closed, and with the row
 * the button that has just taken the focus back.
 */
function followRemoval(element: HTMLElement, section: Element | null) {
	const observer = new MutationObserver(() => {
		if (element.isConnected) return;
		observer.disconnect();
		if (document.activeElement === document.body) focusHeading(section);
	});
	observer.observe(document.body, { childList: true, subtree: true });
	setTimeout(() => observer.disconnect(), 10_000);
}

/**
 * Where the focus goes when a dialog closes that no `DialogTrigger` opened. The dialog library
 * then gives it to nothing. It returns to what had it (or to `returnTo`), and when that is gone,
 * such as a removed row's button, to the heading of the section the dialog was asked from.
 *
 * Render `marker` beside the dialog and pass `onCloseAutoFocus` to its content.
 */
export function useFocusReturn(returnTo?: RefObject<HTMLElement | null>) {
	const [opener] = useState(() =>
		typeof document === "undefined" ? null : document.activeElement,
	);
	const section = useRef<Element | null>(null);
	const place = useCallback((element: HTMLElement | null) => {
		if (element) section.current = element.closest("section");
	}, []);

	function onCloseAutoFocus(event: Event) {
		event.preventDefault();
		const back = returnTo?.current ?? opener;
		if (back instanceof HTMLElement && back.isConnected && back !== document.body) {
			back.focus();
			if (document.activeElement === back) {
				followRemoval(back, section.current);
				return;
			}
		}
		focusHeading(section.current);
	}

	return { marker: <span ref={place} hidden />, onCloseAutoFocus };
}
