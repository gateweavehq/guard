/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./server-settings.tsx", import.meta.url), "utf8");

describe("server settings search loading", () => {
	it("never drops a rejected search load", () => {
		expect(source).toMatch(/try \{\n\t\t\tresult = await authClient\.\$fetch<Settings>/);
		expect(source).toMatch(
			/catch \{\n\t\t\tif \(mine === asked\.current\) setError\(TEXT\.somethingWrong\);/,
		);
	});

	it("marks the debounced load as deliberately not awaited", () => {
		expect(source).toMatch(/setTimeout\(\(\) => void load\(search\.trim\(\)\.toLowerCase\(\), 0\)/);
	});
});
