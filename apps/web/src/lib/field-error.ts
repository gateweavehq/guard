/**
 * Ties the error a form shows to a field, so that it is read again on reaching the field. `invalid`
 * is for an error that can only be about that field; a refusal of the whole form marks none.
 */
export function fieldError(
	error: unknown,
	errorId: string,
	{ invalid = false, hintId }: { invalid?: boolean; hintId?: string } = {},
) {
	return {
		"aria-invalid": error && invalid ? true : undefined,
		"aria-describedby":
			[error ? errorId : undefined, hintId].filter(Boolean).join(" ") || undefined,
	};
}
