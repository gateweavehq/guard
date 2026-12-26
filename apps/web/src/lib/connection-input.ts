import { z } from "zod";
import { MAX_DISMISS_REASON, MAX_NAME } from "./connection-schemas";

// The server reads what people change about connections and findings with these. They live apart
// from connection-schemas.ts, which the pages import, so that zod stays out of the browser.

const id = z.string().min(1).max(64);

/** A token as Cloudflare and GitHub give one out: printable ASCII, no spaces, 20 to 400 long. */
export const tokenField = z
	.string()
	.trim()
	.regex(
		/^[\x21-\x7e]{20,400}$/,
		"That doesn't look like a token: 20 to 400 characters, no spaces.",
	);

const nameField = z
	.string()
	.trim()
	.max(MAX_NAME)
	.optional()
	.transform((name) => name || undefined);

export const ConnectionAction = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("connect-cloudflare"),
		accountId: z
			.string()
			.trim()
			.toLowerCase()
			.regex(
				/^[0-9a-f]{32}$/,
				"A Cloudflare account id is 32 characters, digits and the letters a to f.",
			),
		name: nameField,
		token: tokenField,
	}),
	z.object({
		action: z.literal("connect-github"),
		repository: z.string().trim().min(1).max(300),
		name: nameField,
		token: tokenField,
	}),
	z.object({ action: z.literal("replace-token"), id, token: tokenField }),
	z.strictObject({ action: z.literal("credential-impact"), id, enabled: z.boolean() }),
	z.object({ action: z.literal("scan"), id }),
	z.object({ action: z.literal("remove"), id }),
]);

export type ConnectionActionInput = z.input<typeof ConnectionAction>;

export const FindingAction = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("dismiss"),
		id,
		reason: z.string().trim().min(1, "Say why.").max(MAX_DISMISS_REASON),
	}),
	z.object({ action: z.literal("undismiss"), id }),
	// Any member may say they have looked: it is theirs alone, and the page clears its "New" marks.
	z.object({ action: z.literal("seen"), at: z.number().int().nonnegative().optional() }),
	// Filing only makes an issue in the team's own Track, so any member may ask for it.
	z.object({ action: z.literal("file"), id }),
	z.object({ action: z.literal("ask-fix"), id }),
]);

export type FindingActionInput = z.input<typeof FindingAction>;
