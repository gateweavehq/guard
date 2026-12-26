import * as v from "valibot";
import { expected, fieldObject } from "./input-validation";

// The server reads a change of notifications with this. It lives apart from notification-schemas.ts,
// which the pages import, to keep server input checks out of the browser.

/** What a member changes about their notifications in one workspace. Each switch saves alone. */
export const NotificationChange = v.pipe(
	v.unknown(),
	v.check((value) => !Array.isArray(value), expected("object")),
	fieldObject({
		alertEmail: v.optional(v.boolean(expected("boolean"))),
		digestEmail: v.optional(v.boolean(expected("boolean"))),
	}),
	v.check(
		(change) => change.alertEmail !== undefined || change.digestEmail !== undefined,
		"That isn't a change we know.",
	),
);

export type NotificationChangeInput = v.InferOutput<typeof NotificationChange>;
