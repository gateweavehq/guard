import { type ReactNode, type RefObject, useState } from "react";
import { LiveButton } from "#/components/live-button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "#/components/ui/dialog";
import { useFocusReturn } from "./focus-return";

/**
 * Asks before doing something that cannot be undone. `onConfirm` may be async; the dialog
 * stays open, with its buttons disabled, until it settles.
 */
export function ConfirmDialog({
	title,
	children,
	confirmLabel,
	onConfirm,
	onClose,
	returnFocus,
}: {
	title: string;
	children: ReactNode;
	confirmLabel: string;
	onConfirm: () => Promise<void> | void;
	onClose: () => void;
	/** Takes the focus back, when what was pressed to ask will be gone by then (a menu item). */
	returnFocus?: RefObject<HTMLElement | null>;
}) {
	const [pending, setPending] = useState(false);
	const { marker, onCloseAutoFocus } = useFocusReturn(returnFocus);

	async function confirm() {
		setPending(true);
		try {
			await onConfirm();
		} finally {
			setPending(false);
		}
		onClose();
	}

	return (
		<>
			{marker}
			<Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
				<DialogContent className="max-w-sm" onCloseAutoFocus={onCloseAutoFocus}>
					<DialogHeader>
						{/* A title can hold an address or a name with no spaces, which must wrap on a phone. */}
						<DialogTitle className="wrap-anywhere">{title}</DialogTitle>
						<DialogDescription>{children}</DialogDescription>
					</DialogHeader>
					<DialogFooter className="gap-2">
						<LiveButton variant="outline" onClick={onClose} disabled={pending}>
							Cancel
						</LiveButton>
						<LiveButton variant="destructive" onClick={confirm} disabled={pending}>
							{confirmLabel}
						</LiveButton>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
