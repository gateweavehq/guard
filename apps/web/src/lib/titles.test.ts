import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A page's title belongs in its route's `head`, which the router applies on every navigation,
 * so a page without one falls back to the product's name instead of keeping the page before
 * it's (MAIL-69). These are the pages that deliberately rely on the root title.
 */
const UNTITLED = new Set([
	"index.tsx",
	"login.tsx",
	"$workspace.tsx",
	"$workspace/index.tsx",
	// A layout whose leaves each name themselves, and redirects that never render a page.
	"$workspace/settings.tsx",
	"$workspace/settings.index.tsx",
	"$workspace_.settings.track.connected.tsx",
]);

function* routeFiles(dir: string): Generator<string> {
	for (const entry of readdirSync(dir)) {
		if (entry === "api") continue;
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) yield* routeFiles(path);
		else if (entry.endsWith(".tsx")) yield path;
	}
}

const routes = join(__dirname, "../routes");
const routeKey = (file: string) => relative(routes, file).split(sep).join("/");

describe("route titles", () => {
	it("every page route names itself in its head or is deliberately untitled", () => {
		const missing: string[] = [];
		for (const file of routeFiles(routes)) {
			const name = routeKey(file);
			if (name === "__root.tsx") continue;
			const source = readFileSync(file, "utf8");
			if (!source.includes("createFileRoute")) continue;
			if (!/\bhead\s*:/.test(source) && !UNTITLED.has(name)) missing.push(name);
		}
		expect(missing).toEqual([]);
	});

	it("only pages whose title is decided in the browser use the title hook", () => {
		const offenders: string[] = [];
		for (const file of routeFiles(routes)) {
			if (/useDocumentTitle\(/.test(readFileSync(file, "utf8"))) offenders.push(routeKey(file));
		}
		// A fragment invitation's workspace and the account page's post-action states are known
		// only in the browser; both routes also name themselves in their head.
		expect(offenders.sort()).toEqual(["invite.index.tsx", "settings.account.tsx"]);
	});

	it("no shared component sets the title, so leaving its page cannot leave the title behind", () => {
		const components = join(__dirname, "../components");
		const offenders = readdirSync(components, { recursive: true })
			.map(String)
			.filter((f) => /\.tsx$/.test(f))
			.filter((f) => /useDocumentTitle\(/.test(readFileSync(join(components, f), "utf8")));
		expect(offenders).toEqual([]);
	});
});
