import { z } from "zod";

// The server reads a change of notifications with this. It lives apart from notification-schemas.ts,
// which the pages import, so that zod stays out of the browser.

/** What a member changes about their notifications in one workspace. Each switch saves alone. */
export const NotificationChange = z
	.object({ alertEmail: z.boolean().optional(), digestEmail: z.boolean().optional() })
	.refine((change) => change.alertEmail !== undefined || change.digestEmail !== undefined, {
		message: "That isn't a change we know.",
	});

export type NotificationChangeInput = z.input<typeof NotificationChange>;
