import * as v from "valibot";
import { actionError, expected, fieldObject, lengthError } from "./input-validation";

// The server reads what people change about Track with these. They live apart from track-schemas.ts,
// which the pages import, to keep server input checks out of the browser.

/**
 * An agent member's key as Track makes them: `gwt_` and 43 characters. Checked here so that
 * something that is plainly not one is refused before it is sent anywhere.
 */
export const trackKeyField = v.pipe(
	v.string(expected("string")),
	v.trim(),
	v.regex(
		/^gwt_[A-Za-z0-9_-]{43}$/,
		"That doesn't look like an agent key from Track: it is gwt_ and 43 more characters. Copy it again from the agent's page in Track.",
	),
);

const blankToUndefined = (value: unknown) =>
	typeof value === "string" && value.trim() === "" ? undefined : value;

export const TrackAction = v.variant(
	"action",
	[
		fieldObject({
			action: v.literal("save"),
			address: v.pipe(
				v.string(expected("string")),
				v.trim(),
				v.minLength(1, "Say where Track is."),
				v.maxLength(300, lengthError),
			),
			workspace: v.pipe(
				v.string(expected("string")),
				v.trim(),
				v.regex(
					/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/,
					"A workspace slug is letters, digits and dashes.",
				),
			),
			team: v.pipe(
				v.string(expected("string")),
				v.trim(),
				v.toUpperCase(),
				v.regex(/^[A-Z][A-Z0-9]{0,6}$/, "A team key is 1 to 7 letters or digits, such as ENG."),
			),
			fixLabel: v.optional(
				v.pipe(
					v.unknown(),
					v.transform(blankToUndefined),
					v.optional(v.pipe(v.string(expected("string")), v.trim(), v.maxLength(64, lengthError))),
				),
			),
			// Left out, the key already kept is used again: only when the address is unchanged.
			key: v.optional(
				v.pipe(v.unknown(), v.transform(blankToUndefined), v.optional(trackKeyField)),
			),
		}),
		fieldObject({ action: v.literal("remove") }),
		fieldObject({
			action: v.literal("source"),
			connectionId: v.pipe(v.string(expected("string")), v.minLength(1, lengthError)),
			address: v.optional(
				v.pipe(
					v.string(expected("string")),
					v.trim(),
					v.minLength(1, lengthError),
					v.maxLength(300, lengthError),
				),
			),
			key: v.pipe(
				v.string(expected("string")),
				v.length(47, "Paste a source key from Track."),
				v.regex(/^gws_[A-Za-z0-9_-]{43}$/, "Paste a source key from Track."),
			),
		}),
	],
	actionError,
);

export type TrackActionInput = v.InferInput<typeof TrackAction>;
