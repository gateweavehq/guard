import { describe, expect, it } from "vitest";
import { UnsupportedLockfileError } from "../src/errors";
import {
	isUnreadLockfile,
	lockfileFormat,
	parseBunLock,
	parseLockfile,
	parseNpmLock,
	parsePnpmLock,
} from "../src/lockfiles";

const PNPM_9 = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      react:
        specifier: ^18.3.1
        version: 18.3.1
      react-dom:
        specifier: ^18.3.1
        version: 18.3.1(react@18.3.1)

packages:

  '@babel/code-frame@7.24.7':
    resolution: {integrity: sha512-abc}
    engines: {node: '>=6.9.0'}

  js-tokens@4.0.0:
    resolution: {integrity: sha512-def}

  react-dom@18.3.1:
    resolution: {integrity: sha512-ghi}
    peerDependencies:
      react: ^18.3.1

  react@18.3.1:
    resolution: {integrity: sha512-jkl}

  tiny-fork@https://codeload.github.com/someone/tiny-fork/tar.gz/0123456789abcdef:
    resolution: {tarball: https://codeload.github.com/someone/tiny-fork/tar.gz/0123456789abcdef}
    version: 1.0.0

snapshots:

  '@babel/code-frame@7.24.7':
    dependencies:
      js-tokens: 4.0.0

  js-tokens@4.0.0: {}

  react-dom@18.3.1(react@18.3.1):
    dependencies:
      react: 18.3.1

  react@18.3.1: {}
`;

const PNPM_6 = `lockfileVersion: '6.0'

dependencies:
  react-dom:
    specifier: ^18.2.0
    version: 18.2.0(react@18.2.0)

packages:

  /loose-envify@1.4.0:
    resolution: {integrity: sha512-x}
    hasBin: true
    dependencies:
      js-tokens: 4.0.0
    dev: false

  /react-dom@18.2.0(react@18.2.0):
    resolution: {integrity: sha512-y}
    peerDependencies:
      react: ^18.2.0
    dev: false

  github.com/someone/thing/abcdef:
    resolution: {tarball: https://codeload.github.com/someone/thing/tar.gz/abcdef}
    name: thing
    version: 2.0.0
    dev: false
`;

const NPM_3 = JSON.stringify({
	name: "app",
	version: "1.0.0",
	lockfileVersion: 3,
	requires: true,
	packages: {
		"": { name: "app", workspaces: ["packages/*"], dependencies: { lodash: "^4.17.0" } },
		"node_modules/lodash": {
			version: "4.17.20",
			resolved: "https://registry.npmjs.org/lodash/-/lodash-4.17.20.tgz",
		},
		"node_modules/@scope/util": {
			version: "1.0.0",
			resolved: "https://registry.npmjs.org/@scope/util/-/util-1.0.0.tgz",
		},
		"node_modules/my-react": {
			name: "react",
			version: "18.3.1",
			resolved: "https://registry.npmjs.org/react/-/react-18.3.1.tgz",
		},
		"node_modules/web": { resolved: "packages/web", link: true },
		"packages/web": { name: "web", version: "0.1.0" },
		"packages/web/node_modules/lodash": {
			version: "4.17.21",
			resolved: "https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz",
		},
		"node_modules/forked": {
			version: "1.0.0",
			resolved: "git+ssh://git@github.com/someone/forked.git#0123456789abcdef",
		},
	},
});

// Written by Bun 1.5: an alias, git, a tarball, a local folder, a workspace member with a version of
// its own, and trailing commas.
const BUN_2 = `{
  "lockfileVersion": 2,
  "configVersion": 1,
  "workspaces": {
    "": {
      "name": "app",
      "dependencies": {
        "@types/ms": "2.1.0",
        "is-number": "7.0.0",
        "kind": "https://registry.npmjs.org/kind-of/-/kind-of-6.0.3.tgz",
        "local-dep": "file:./local-dep",
        "ms": "github:vercel/ms#2.1.3",
        "my-odd": "npm:is-odd@3.0.1",
      },
    },
    "packages/web": {
      "name": "web",
      "version": "1.0.0",
      "dependencies": {
        "is-number": "6.0.0",
      },
    },
  },
  "packages": {
    "@types/ms": ["@types/ms@2.1.0", "", {}, "sha512-a=="],

    "is-number": ["is-number@7.0.0", "", {}, "sha512-b=="],

    "kind": ["kind-of@https://registry.npmjs.org/kind-of/-/kind-of-6.0.3.tgz", {}, "sha512-c=="],

    "local-dep": ["local-dep@file:local-dep", {}],

    "ms": ["ms@github:vercel/ms#1c6264b", {}, "vercel-ms-1c6264b", "sha512-d=="],

    "my-odd": ["is-odd@3.0.1", "", { "dependencies": { "is-number": "^6.0.0" } }, "sha512-e=="],

    "web": ["web@workspace:packages/web"],

    "my-odd/is-number": ["is-number@6.0.0", "", {}, "sha512-f=="],

    "web/is-number": ["is-number@6.0.0", "", {}, "sha512-f=="],
  }
}
`;

describe("pnpm lockfiles", () => {
	it("lists the registry packages of a version 9 lockfile once each", () => {
		const lockfile = parsePnpmLock(PNPM_9);
		expect(lockfile.version).toBe("9.0");
		expect(lockfile.packages).toEqual([
			{ ecosystem: "npm", name: "@babel/code-frame", version: "7.24.7" },
			{ ecosystem: "npm", name: "js-tokens", version: "4.0.0" },
			{ ecosystem: "npm", name: "react", version: "18.3.1" },
			{ ecosystem: "npm", name: "react-dom", version: "18.3.1" },
		]);
	});

	it("reads the same packages from a lockfile checked out with Windows line endings", () => {
		expect(parsePnpmLock(PNPM_9.replaceAll("\n", "\r\n")).packages).toEqual(
			parsePnpmLock(PNPM_9).packages,
		);
	});

	it("reads version 6 keys, dropping peer suffixes and packages from git", () => {
		expect(parsePnpmLock(PNPM_6).packages).toEqual([
			{ ecosystem: "npm", name: "loose-envify", version: "1.4.0" },
			{ ecosystem: "npm", name: "react-dom", version: "18.2.0" },
		]);
	});

	it("reads a lockfile with no packages", () => {
		expect(
			parsePnpmLock("lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n\npackages: {}\n").packages,
		).toEqual([]);
	});

	it("says which lockfile versions it reads", () => {
		expect(() => parsePnpmLock("lockfileVersion: 5.4\n\npackages:\n\n  /react/18.2.0:\n")).toThrow(
			UnsupportedLockfileError,
		);
		expect(() => parsePnpmLock("packages:\n")).toThrow(UnsupportedLockfileError);
	});
});

describe("npm lockfiles", () => {
	it("lists installed packages with their real names, leaving out workspaces, links and git", () => {
		const lockfile = parseNpmLock(NPM_3);
		expect(lockfile.version).toBe("3");
		expect(lockfile.packages).toEqual([
			{ ecosystem: "npm", name: "@scope/util", version: "1.0.0" },
			{ ecosystem: "npm", name: "lodash", version: "4.17.20" },
			{ ecosystem: "npm", name: "lodash", version: "4.17.21" },
			{ ecosystem: "npm", name: "react", version: "18.3.1" },
		]);
	});

	it("turns down version 1 lockfiles and files that are not lockfiles", () => {
		expect(() => parseNpmLock(JSON.stringify({ lockfileVersion: 1, dependencies: {} }))).toThrow(
			/version 1 is not supported/,
		);
		expect(() => parseNpmLock("{")).toThrow(UnsupportedLockfileError);
		expect(() => parseNpmLock('{"name":"app"}')).toThrow(UnsupportedLockfileError);
	});
});

describe("Bun lockfiles", () => {
	it("lists registry packages once each, by their real names", () => {
		const lockfile = parseBunLock(BUN_2);
		expect(lockfile.version).toBe("2");
		expect(lockfile.packages).toEqual([
			{ ecosystem: "npm", name: "@types/ms", version: "2.1.0" },
			{ ecosystem: "npm", name: "is-number", version: "6.0.0" },
			{ ecosystem: "npm", name: "is-number", version: "7.0.0" },
			{ ecosystem: "npm", name: "is-odd", version: "3.0.1" },
		]);
	});

	it("reads the same packages from a lockfile checked out with Windows line endings", () => {
		expect(parseBunLock(BUN_2.replaceAll("\n", "\r\n")).packages).toEqual(
			parseBunLock(BUN_2).packages,
		);
	});

	it("leaves what a string says alone when it takes out trailing commas", () => {
		const lockfile = parseBunLock(
			String.raw`{"lockfileVersion": 1, "packages": {"a": ["a@1.0.0", "", {"bin": "\",]"}, "",],},}`,
		);
		expect(lockfile.packages).toEqual([{ ecosystem: "npm", name: "a", version: "1.0.0" }]);
	});

	it("lists what is installed, not what an override asks for", () => {
		const lockfile = parseBunLock(`{
  "lockfileVersion": 3,
  "overrides": {
    "parent": { ".": "2.0.0", "child": "1.5.0", },
    "gone": "9.9.9",
  },
  "packages": {
    "child": ["child@1.5.0", "", {}, "sha512-a=="],
  },
}`);
		expect(lockfile.packages).toEqual([{ ecosystem: "npm", name: "child", version: "1.5.0" }]);
	});

	it("gives up quickly on a large damaged file", () => {
		const start = performance.now();
		expect(() => parseBunLock(`{"a${'\\\\"'.repeat(500_000)}`)).toThrow(UnsupportedLockfileError);
		expect(() => parseBunLock(`{"a": [${",\n".repeat(500_000)}`)).toThrow(UnsupportedLockfileError);
		expect(performance.now() - start).toBeLessThan(5_000);
	});

	it("reads every lockfile version Bun has written, and turns down a newer one", () => {
		for (const version of [0, 1, 2, 3]) {
			const text = BUN_2.replace('"lockfileVersion": 2', `"lockfileVersion": ${version}`);
			expect(parseBunLock(text).packages).toHaveLength(4);
		}
		expect(() => parseBunLock('{"lockfileVersion": 4, "packages": {}}')).toThrow(
			/version 4 is not supported/,
		);
	});

	it("turns down a damaged file instead of reading it as one without packages", () => {
		expect(parseBunLock('{"lockfileVersion": 1, "packages": {}}').packages).toEqual([]);
		for (const text of [
			"",
			BUN_2.slice(0, -40),
			'{"lockfileVersion": 1}',
			'{"packages": {}}',
			'{"lockfileVersion": 1, "packages": {,}}',
			'{"lockfileVersion": 1, "packages": {"a": ["a@1.0.0", { , }]}}',
			'{"lockfileVersion": 1, "packages": {"a": ["a@1.0.0",,]}}',
			'{"lockfileVersion": 1, "packages": {"a": []}}',
			'{"lockfileVersion": 1, "packages": {"a": "a@1.0.0"}}',
		]) {
			expect(() => parseBunLock(text), text.slice(0, 60)).toThrow(UnsupportedLockfileError);
		}
	});
});

describe("lockfileFormat", () => {
	it("knows lockfiles by their file name, wherever they are", () => {
		expect(lockfileFormat("pnpm-lock.yaml")).toBe("pnpm");
		expect(lockfileFormat("apps/web/package-lock.json")).toBe("npm");
		expect(lockfileFormat("npm-shrinkwrap.json")).toBe("npm");
		expect(lockfileFormat("web/bun.lock")).toBe("bun");
		expect(lockfileFormat("yarn.lock")).toBeNull();
		expect(lockfileFormat("bun.lockb")).toBeNull();
		expect(lockfileFormat("docs/pnpm-lock.yaml.md")).toBeNull();
		expect(lockfileFormat("constructor")).toBeNull();
	});

	it("knows the lockfiles it cannot read, which are never one it can", () => {
		expect(isUnreadLockfile("web/bun.lockb")).toBe(true);
		expect(isUnreadLockfile("yarn.lock")).toBe(true);
		expect(isUnreadLockfile("bun.lock")).toBe(false);
	});

	it("parses by path", () => {
		expect(parseLockfile("web/bun.lock", BUN_2).format).toBe("bun");
		expect(parseLockfile("apps/web/package-lock.json", NPM_3).format).toBe("npm");
		expect(() => parseLockfile("yarn.lock", "")).toThrow(UnsupportedLockfileError);
	});
});
