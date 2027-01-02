import assert from "node:assert/strict";
import { test } from "node:test";
import { jobsFor } from "./ci-paths.mjs";

test("notes and editor settings run neither job", () => {
	assert.deepEqual(jobsFor(["README.md", "CHANGELOG.md", ".vscode/settings.json"]), {
		code: false,
		e2e: false,
		documents: true,
		complete: true,
	});
});

test("documents run neither job", () => {
	for (const path of ["docs/mcp.md", "docs/self-hosting.md", "docs/diagram.svg"]) {
		assert.deepEqual(
			jobsFor([path]),
			{ code: false, e2e: false, documents: true, complete: true },
			path,
		);
	}
});

test("repository settings that unit tests read run the check, not the browser", () => {
	for (const path of [".github/dependabot.yml", ".github/workflows/deploy.yml"]) {
		assert.deepEqual(
			jobsFor([path]),
			{ code: true, e2e: false, documents: false, complete: true },
			path,
		);
	}
});

test("the CI workflow and the selector run both jobs", () => {
	assert.deepEqual(jobsFor([".github/workflows/ci.yml"]), {
		code: true,
		e2e: true,
		documents: false,
		complete: true,
	});
	assert.deepEqual(jobsFor(["scripts/ci-paths.mjs"]), {
		code: true,
		e2e: true,
		documents: false,
		complete: true,
	});
});

test("unit-test and script-only changes do not run browser tests", () => {
	for (const path of [
		"apps/web/test/app-shell.test.ts",
		"apps/web/src/lib/dates.test.ts",
		"packages/scan/test/traffic.test.ts",
		"scripts/update-copy.mjs",
	]) {
		assert.deepEqual(
			jobsFor([path]),
			{ code: true, e2e: false, documents: false, complete: true },
			path,
		);
	}
});

test("application, end-to-end, dependency and unknown paths run both jobs", () => {
	for (const path of [
		"apps/web/src/routes/index.tsx",
		"apps/web/e2e/app.spec.ts",
		"packages/scan/src/traffic.ts",
		"package.json",
		"bun.lock",
		"wrangler.jsonc",
		"made-up-directory/file.txt",
	]) {
		assert.deepEqual(
			jobsFor([path]),
			{ code: true, e2e: true, documents: false, complete: true },
			path,
		);
	}
});

test("one affecting path is enough, and an empty list fails closed", () => {
	assert.deepEqual(jobsFor(["docs/quickstart.md", "apps/web/test/app.test.ts"]), {
		code: true,
		e2e: false,
		documents: true,
		complete: true,
	});
	assert.deepEqual(jobsFor([]), { code: true, e2e: true, documents: false, complete: false });
});
