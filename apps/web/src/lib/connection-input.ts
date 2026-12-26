import * as v from "valibot";
import { MAX_DISMISS_REASON, MAX_NAME } from "./connection-schemas";
import { actionError, expected, fieldObject, integerError, lengthError } from "./input-validation";

// The server reads what people change about connections and findings with these. They live apart
// from connection-schemas.ts, which the pages import, to keep server input checks out of the browser.

const id = v.pipe(
	v.string(expected("string")),
	v.minLength(1, lengthError),
	v.maxLength(64, lengthError),
);

/** A token as Cloudflare and GitHub give one out: printable ASCII, no spaces, 20 to 400 long. */
export const tokenField = v.pipe(
	v.string(expected("string")),
	v.trim(),
	v.regex(
		/^[\x21-\x7e]{20,400}$/,
		"That doesn't look like a token: 20 to 400 characters, no spaces.",
	),
);

const nameField = v.pipe(
	v.optional(v.pipe(v.string(expected("string")), v.trim(), v.maxLength(MAX_NAME, lengthError))),
	v.transform((name) => name || undefined),
);

export const ConnectionAction = v.variant(
	"action",
	[
		fieldObject({
			action: v.literal("connect-cloudflare"),
			accountId: v.pipe(
				v.string(expected("string")),
				v.trim(),
				v.toLowerCase(),
				v.regex(
					/^[0-9a-f]{32}$/,
					"A Cloudflare account id is 32 characters, digits and the letters a to f.",
				),
			),
			name: nameField,
			token: tokenField,
		}),
		fieldObject({
			action: v.literal("connect-github"),
			repository: v.pipe(
				v.string(expected("string")),
				v.trim(),
				v.minLength(1, lengthError),
				v.maxLength(300, lengthError),
			),
			name: nameField,
			token: tokenField,
		}),
		fieldObject({ action: v.literal("replace-token"), id, token: tokenField }),
		fieldObject(
			{ action: v.literal("credential-impact"), id, enabled: v.boolean(expected("boolean")) },
			true,
		),
		fieldObject({ action: v.literal("scan"), id }),
		fieldObject({ action: v.literal("remove"), id }),
	],
	actionError,
);

export type ConnectionActionInput = v.InferInput<typeof ConnectionAction>;

export const FindingAction = v.variant(
	"action",
	[
		fieldObject({
			action: v.literal("dismiss"),
			id,
			reason: v.pipe(
				v.string(expected("string")),
				v.trim(),
				v.minLength(1, "Say why."),
				v.maxLength(MAX_DISMISS_REASON, lengthError),
			),
		}),
		fieldObject({ action: v.literal("undismiss"), id }),
		// Any member may say they have looked: it is theirs alone, and the page clears its "New" marks.
		fieldObject({
			action: v.literal("seen"),
			at: v.optional(
				v.pipe(
					v.number(expected("number")),
					v.safeInteger(integerError),
					v.minValue(0, integerError),
				),
			),
		}),
		// Filing only makes an issue in the team's own Track, so any member may ask for it.
		fieldObject({ action: v.literal("file"), id }),
		fieldObject({ action: v.literal("ask-fix"), id }),
	],
	actionError,
);

export type FindingActionInput = v.InferInput<typeof FindingAction>;
