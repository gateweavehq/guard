import { createFileRoute } from "@tanstack/react-router";
import * as v from "valibot";
import { FindingFilters } from "#/lib/connection-schemas";

export const Route = createFileRoute("/api/findings/$workspace")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const { readFindings } = await import("#/server/connections/findings-gateway");
				const query = Object.fromEntries(new URL(request.url).searchParams);
				return readFindings(params.workspace, v.parse(FindingFilters, query));
			},
			POST: async ({ request, params }) => {
				const { changeFindings } = await import("#/server/connections/findings-gateway");
				return changeFindings(request, params.workspace);
			},
		},
	},
});
