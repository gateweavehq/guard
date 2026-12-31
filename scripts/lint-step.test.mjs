import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("CI runs the type-aware correctness lint", () => {
	assert.equal(manifest.scripts.lint, "oxlint --type-aware --deny-warnings");
	assert.match(workflow, /- name: Promise correctness\n\s+run: bun run lint/);
});
