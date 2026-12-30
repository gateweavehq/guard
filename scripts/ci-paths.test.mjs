import assert from "node:assert/strict";
import { test } from "node:test";
import { jobsFor } from "./ci-paths.mjs";

test("documentation and repository metadata run neither job", () => {
	assert.deepEqual(jobsFor(["docs/self-hosting.md"]), { check: false, e2e: false, complete: true });
	assert.deepEqual(jobsFor(["README.md", ".github/CODEOWNERS", ".vscode/settings.json"]), {
		check: false,
		e2e: false,
		complete: true,
	});
});

test("other workflow files run neither job, but the CI workflow and selector run both", () => {
	assert.deepEqual(jobsFor([".github/workflows/deploy.yml", ".gitleaks.toml"]), {
		check: false,
		e2e: false,
		complete: true,
	});
	assert.deepEqual(jobsFor([".github/workflows/ci.yml"]), {
		check: true,
		e2e: true,
		complete: true,
	});
	assert.deepEqual(jobsFor(["scripts/ci-paths.mjs"]), { check: true, e2e: true, complete: true });
});

test("unit-test and script-only changes do not run browser tests", () => {
	for (const path of [
		"apps/web/test/app-shell.test.ts",
		"apps/web/src/lib/dates.test.ts",
		"packages/scan/test/traffic.test.ts",
		"scripts/update-copy.mjs",
	]) {
		assert.deepEqual(jobsFor([path]), { check: true, e2e: false, complete: true }, path);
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
		assert.deepEqual(jobsFor([path]), { check: true, e2e: true, complete: true }, path);
	}
});

test("one affecting path is enough, and an empty list fails closed", () => {
	assert.deepEqual(jobsFor(["docs/quickstart.md", "apps/web/test/app.test.ts"]), {
		check: true,
		e2e: false,
		complete: true,
	});
	assert.deepEqual(jobsFor([]), { check: true, e2e: true, complete: false });
});
