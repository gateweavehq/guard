import { createServerFn } from "@tanstack/react-start";
import { requiredText } from "./server-input";

/**
 * The signed-in user's membership in the workspace with this slug; null when they are not a member,
 * and "signed-out" when nobody is signed in, which the page answers by sending them to sign in.
 */
export const getWorkspace = createServerFn({ method: "GET" })
	.validator(requiredText)
	.handler(async ({ data: slug }) => {
		const { memberOrSignedOut } = await import("#/server/access");
		const { db } = await import("#/server/auth");
		const { ownsServer } = await import("#/server/auth/deployment");
		const { legalLinks } = await import("#/server/legal");
		const member = await memberOrSignedOut(slug);
		if (member === "signed-out" || !member) return member;
		const { user, membership } = member;
		return {
			id: membership.workspaceId,
			slug,
			name: membership.workspaceName,
			role: membership.role,
			userId: user.id,
			/** Whether this person runs the server, which is what shows them its page. */
			ownsServer: await ownsServer(db, user.id),
			user: { id: user.id, name: user.name, email: user.email, image: user.image ?? null },
			legal: legalLinks(),
		};
	});

export type Workspace = Exclude<Awaited<ReturnType<typeof getWorkspace>>, null | "signed-out">;
