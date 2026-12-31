import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/webhooks/$workspace")({
	server: {
		handlers: {
			GET: async ({ params }) => {
				const { readWebhook } = await import("#/server/webhooks/gateway");
				return readWebhook(params.workspace);
			},
			POST: async ({ request, params }) => {
				const { changeWebhook } = await import("#/server/webhooks/gateway");
				return changeWebhook(request, params.workspace);
			},
		},
	},
});
