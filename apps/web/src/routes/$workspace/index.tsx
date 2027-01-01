import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { neverAWorkspace } from "#/lib/slug";

// A workspace opens on its findings.
export const Route = createFileRoute("/$workspace/")({
	beforeLoad: ({ params }) => {
		// An address like "/robots.txt" comes here: it is not found, not a way to sign in.
		if (neverAWorkspace(params.workspace)) throw notFound();
		throw redirect({ to: "/$workspace/findings", params, replace: true });
	},
});
