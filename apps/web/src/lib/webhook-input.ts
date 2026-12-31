import * as v from "valibot";

// The server reads a change of the webhook with this; kept from the browser, like the other inputs.
export const WebhookAction = v.variant("action", [
	v.object({ action: v.literal("add"), url: v.string() }),
	v.object({ action: v.literal("test") }),
	v.object({ action: v.literal("rotate") }),
	v.object({ action: v.literal("remove") }),
]);

export type WebhookActionInput = v.InferOutput<typeof WebhookAction>;
