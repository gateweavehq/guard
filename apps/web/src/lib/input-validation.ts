import * as v from "valibot";

// These are public response messages. Never include a field value in a type error.
export function expected(type: string) {
	return ({ input }: v.BaseIssue<unknown>) => {
		const received =
			input === null
				? "null"
				: Array.isArray(input)
					? "array"
					: Number.isNaN(input)
						? "NaN"
						: typeof input;
		return `Invalid input: expected ${type}, received ${received}`;
	};
}

export function fieldObject<T extends v.ObjectEntries>(fields: T, strict = false) {
	function message(issue: v.BaseIssue<unknown>) {
		const place = issue.path?.[0];
		if (!place) return expected("object")(issue);
		const entry = fields[String(place.key)];
		if (Object.hasOwn(fields, String(place.key)) && entry) {
			// A missing field has no value to validate. Recover its own required-field message.
			const result = v.safeParse(entry, undefined);
			if (!result.success) return result.issues[0].message;
		}
		const keys = Object.keys(place.input ?? {}).filter((k) => !Object.hasOwn(fields, k));
		return `Unrecognized key${keys.length === 1 ? "" : "s"}: ${keys.map((k) => JSON.stringify(k)).join(", ")}`;
	}
	return strict ? v.strictObject(fields, message) : v.object(fields, message);
}

export function actionError(issue: v.BaseIssue<unknown>) {
	const place = issue.path?.[0];
	if (!place) return expected("object")(issue);
	if (Array.isArray(place.input)) return "Invalid input: expected object, received array";
	return (
		"Invalid discriminator value. Expected " +
		issue.expected?.replace(/[()]/g, "").replaceAll('"', "'")
	);
}

export function lengthError(issue: v.BaseIssue<unknown>) {
	const limit = Number(issue.requirement);
	const small = String(issue.input).length < limit;
	const bound = issue.type === "length" ? "exactly " : small ? ">=" : "<=";
	return `Too ${small ? "small" : "big"}: expected string to have ${bound}${limit} characters`;
}

export function integerError(issue: v.BaseIssue<unknown>) {
	const n = Number(issue.input);
	if (!Number.isInteger(n)) return "Invalid input: expected int, received number";
	if (n > Number.MAX_SAFE_INTEGER) return "Too big: expected int to be <=9007199254740991";
	if (n < Number.MIN_SAFE_INTEGER) return "Too small: expected int to be >=-9007199254740991";
	return `Too ${issue.type === "min_value" ? "small: expected number to be >=" : "big: expected number to be <="}${issue.requirement}`;
}

// Keep the sign-up list and the mailer on the same address rules.
export const emailAddress = v.pipe(
	v.string(),
	v.regex(
		/^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/,
	),
);
