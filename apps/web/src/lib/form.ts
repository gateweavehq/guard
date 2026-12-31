/** Text from a form field. A browser file control is never text, so a non-string is empty. */
export function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === "string" ? value : "";
}
