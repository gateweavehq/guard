import { readFileSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseSync } from "vite";
import { expect, it } from "vitest";
import manifest from "../package.json" with { type: "json" };

it("keeps preview on Guard's documented port even when other apps are running", () => {
	const { positionals, values } = parseArgs({
		args: manifest.scripts.preview.split(/\s+/),
		allowPositionals: true,
		options: { port: { type: "string" }, strictPort: { type: "boolean" } },
	});
	expect(positionals).toEqual(["vite", "preview"]);
	expect(values).toEqual({ port: "4761", strictPort: true });
});

it("points relative Vite config imports at files the native loader can find", () => {
	const file = new URL("../vite.config.ts", import.meta.url);
	const parsed = parseSync("vite.config.ts", readFileSync(file, "utf8"));
	expect(parsed.errors).toEqual([]);
	// Native imports use the exact URL. Bundling can mask a missing extension.
	const local = parsed.module.staticImports
		.map(({ moduleRequest }) => moduleRequest.value)
		.filter((name) => name.startsWith("."));
	expect(local.length).toBeGreaterThan(0);
	for (const name of local) {
		expect(statSync(new URL(name, file)).isFile()).toBe(true);
	}
});
