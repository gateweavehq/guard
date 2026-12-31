import { createServerFn } from "@tanstack/react-start";
import { requiredText } from "./server-input";
import type { WebhookActionInput } from "./webhook-input";

export * from "./webhook-schemas";

/** The workspace's webhook, or null for anyone who may not manage it. */
export const getWebhook = createServerFn({ method: "GET" })
	.validator(requiredText)
	.handler(async ({ data: slug }) => {
		const { viewWebhook } = await import("#/server/webhooks/gateway");
		return viewWebhook(slug);
	});

export async function changeWebhook(
	slug: string,
	change: WebhookActionInput,
): Promise<{ ok: true; secret?: string } | { ok: false; error: string }> {
	try {
		const response = await fetch(`/api/webhooks/${encodeURIComponent(slug)}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(change),
		});
		return (await response.json()) as { ok: true; secret?: string } | { ok: false; error: string };
	} catch {
		return { ok: false, error: "That didn't reach the server. Try again." };
	}
}
