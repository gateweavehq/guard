import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

// Guard mails only a verified address, so the Notifications page has to say when yours is not one.

let view = {};

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: object) => ({
		...options,
		useLoaderData: () => ({ view, webhook: null }),
	}),
	notFound: vi.fn(),
	useHydrated: () => true,
}));
vi.mock("#/components/workspace/context", () => ({
	useWorkspace: () => ({ name: "Acme", slug: "acme" }),
}));
vi.mock("#/components/webhook-settings", () => ({ WebhookSettings: () => null }));
vi.mock("#/lib/auth-client", () => ({ authClient: {} }));
vi.mock("#/lib/notifications", () => ({}));
vi.mock("#/lib/webhooks", () => ({}));

async function page(over: object) {
	view = {
		alertEmail: true,
		digestEmail: true,
		email: "ada@example.com",
		emailVerified: true,
		emailConfigured: true,
		...over,
	};
	const { Route } = await import("../../routes/$workspace/settings.notifications");
	const Page = (Route as unknown as { component: ComponentType }).component;
	return renderToStaticMarkup(createElement(Page));
}

it("says that an unverified address gets nothing, and offers to verify it", async () => {
	const html = await page({ emailVerified: false });
	expect(html).toContain("until you verify it");
	expect(html).toContain("Email me a link");
	expect(html).not.toContain("Email goes to");
});

it("says where email goes once the address is verified", async () => {
	const html = await page({});
	expect(html).toContain("Email goes to ada@example.com");
	expect(html).not.toContain("Email me a link");
});

it("offers no link from a server that cannot send one", async () => {
	const html = await page({ emailVerified: false, emailConfigured: false });
	expect(html).not.toContain("Email me a link");
});
