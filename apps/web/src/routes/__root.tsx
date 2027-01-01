import { TanStackDevtools } from "@tanstack/react-devtools";
import { createRootRoute, HeadContent, Link, Scripts } from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import type { ReactNode } from "react";
import { Button } from "#/components/ui/button";
import { Toaster } from "#/components/ui/sonner";
import { Notice } from "#/components/workspace/notice";
import appCss from "../styles.css?url";

const NAME = "Gateweave Guard";
// The first paragraph of the README.
const DESCRIPTION =
	"Security in one place for teams on Cloudflare. Guard reads your account's Security Insights, your zones' WAF and bot activity, and the lockfiles of your repositories, and shows what is wrong in one list. A finding becomes a Gateweave Track issue, or a fix pull request from Gateweave Agents.";

export const Route = createRootRoute({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ title: NAME },
			{ name: "description", content: DESCRIPTION },
			// What a shared link shows. The same on every page, so it says nothing of what a page holds.
			{ property: "og:title", content: NAME },
			{ property: "og:description", content: DESCRIPTION },
			{ property: "og:site_name", content: NAME },
		],
		links: [
			{ rel: "stylesheet", href: appCss },
			{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
			{ rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
		],
	}),
	shellComponent: RootDocument,
	notFoundComponent: NotFound,
});

function RootDocument({ children }: { children: ReactNode }) {
	return (
		<html lang="en">
			<head>
				<HeadContent />
			</head>
			<body>
				{children}
				<Toaster />
				{import.meta.env.DEV && (
					<TanStackDevtools
						config={{ position: "bottom-right" }}
						plugins={[{ name: "TanStack Router", render: <TanStackRouterDevtoolsPanel /> }]}
					/>
				)}
				<Scripts />
			</body>
		</html>
	);
}

function NotFound() {
	return (
		<main className="grid min-h-svh place-items-center">
			<Notice
				title="Page not found"
				action={
					<Button asChild variant="outline">
						<Link to="/">Go to Gateweave Guard</Link>
					</Button>
				}
			>
				Check the address, or start from your workspaces.
			</Notice>
		</main>
	);
}
