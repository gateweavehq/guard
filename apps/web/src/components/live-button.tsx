import { useHydrated } from "@tanstack/react-router";
import type { ComponentProps, MouseEvent } from "react";
import { Button } from "#/components/ui/button";
import { cn } from "#/lib/utils";

/**
 * A button that works only through the page's script, and so stays disabled until there is one. In
 * a form this matters more than it looks: pressed before the script has run, a submit button makes
 * the browser send the form itself, as a GET, with the password in the URL. Disabling the button
 * stops that, Enter included.
 *
 * Once the script runs, `disabled` only says so (`aria-disabled`) and refuses the press. A button
 * that turns natively disabled drops the focus to the top of the page, just as the person who
 * pressed it waits for the answer. Refusing the click also stops Enter in the form's fields.
 */
export function LiveButton({
	disabled,
	className,
	onClick,
	...props
}: ComponentProps<typeof Button>) {
	const hydrated = useHydrated();

	function press(event: MouseEvent<HTMLButtonElement>) {
		if (disabled) event.preventDefault();
		else onClick?.(event);
	}

	return (
		<Button
			{...props}
			className={cn("aria-disabled:pointer-events-none aria-disabled:opacity-50", className)}
			disabled={!hydrated}
			aria-disabled={disabled || undefined}
			onClick={press}
		/>
	);
}
