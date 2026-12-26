import * as v from "valibot";
import { UnsupportedLockfileError } from "./errors";
import { isVersion } from "./semver";

export type Ecosystem = "npm";

/** One package at one version, as a lockfile installs it from a registry. */
export interface InstalledPackage {
	readonly ecosystem: Ecosystem;
	readonly name: string;
	readonly version: string;
}

export type LockfileFormat = "pnpm" | "npm" | "bun";

export interface Lockfile {
	readonly format: LockfileFormat;
	/** The lockfile's own version, such as "9.0" for pnpm or "3" for npm and Bun. */
	readonly version: string;
	/**
	 * Every package installed from a registry, once per version, sorted. Packages from git, a
	 * tarball URL or a local path are left out: OSV knows packages by their registry versions.
	 */
	readonly packages: readonly InstalledPackage[];
}

const FORMATS: Readonly<Record<string, LockfileFormat>> = {
	"pnpm-lock.yaml": "pnpm",
	"package-lock.json": "npm",
	"npm-shrinkwrap.json": "npm",
	"bun.lock": "bun",
};

/**
 * Lockfiles Guard does not read yet. A repository with one is not checked. `bun.lockb` is the binary
 * file Bun wrote before 1.2.
 */
const UNREAD_NAMES = new Set(["yarn.lock", "bun.lockb", "deno.lock"]);

/** Whether a path names a lockfile that Guard cannot read, such as `yarn.lock` or `bun.lockb`. */
export function isUnreadLockfile(path: string): boolean {
	return UNREAD_NAMES.has(path.slice(path.lastIndexOf("/") + 1));
}

/** The lockfile format a path names, or null when it is not a lockfile Guard reads. */
export function lockfileFormat(path: string): LockfileFormat | null {
	const name = path.slice(path.lastIndexOf("/") + 1);
	return Object.hasOwn(FORMATS, name) ? (FORMATS[name] ?? null) : null;
}

export function parseLockfile(path: string, text: string): Lockfile {
	const format = lockfileFormat(path);
	if (format === "pnpm") return parsePnpmLock(text);
	if (format === "npm") return parseNpmLock(text);
	if (format === "bun") return parseBunLock(text);
	throw new UnsupportedLockfileError(`${path} is not a lockfile Guard reads.`);
}

class PackageSet {
	readonly #packages = new Map<string, InstalledPackage>();

	add(name: string, version: string): void {
		if (name === "" || !isVersion(version)) return;
		this.#packages.set(`${name}@${version}`, { ecosystem: "npm", name, version });
	}

	sorted(): InstalledPackage[] {
		return [...this.#packages.values()].sort(
			(a, b) =>
				(a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.version < b.version ? -1 : 1),
		);
	}
}

/** "name@version" or "@scope/name@version"; the version may be a URL with an "@" of its own. */
function splitNameAndVersion(key: string): [string, string] | null {
	const at = key.indexOf("@", 1);
	return at === -1 ? null : [key.slice(0, at), key.slice(at + 1)];
}

/**
 * The key of a two-space-indented YAML mapping entry, unquoted. pnpm writes its lockfile with a
 * fixed layout, so reading the keys of the top-level `packages:` mapping line by line is enough
 * and stays fast on lockfiles of several megabytes, where a full YAML parser would not.
 */
function entryKey(line: string): string | null {
	if (!line.startsWith("  ") || line[2] === " " || line[2] === undefined) return null;
	const rest = line.slice(2);
	const quote = rest[0];
	if (quote === "'") {
		// Single-quoted YAML: '' stands for one quote.
		let key = "";
		for (let index = 1; index < rest.length; index++) {
			const char = rest[index];
			if (char === "'") {
				if (rest[index + 1] === "'") {
					key += "'";
					index++;
					continue;
				}
				return rest[index + 1] === ":" ? key : null;
			}
			key += char;
		}
		return null;
	}
	if (quote === '"') {
		const end = rest.indexOf('"', 1);
		return end > 0 && rest[end + 1] === ":" ? rest.slice(1, end) : null;
	}
	const colon = /:(?:\s|$)/.exec(rest);
	return colon ? rest.slice(0, colon.index) : null;
}

export function parsePnpmLock(text: string): Lockfile {
	const lines = text.split(/\r?\n/);
	const versionLine = lines.find((line) => line.startsWith("lockfileVersion:"));
	const version = versionLine
		?.slice("lockfileVersion:".length)
		.trim()
		.replace(/^(['"])(.*)\1$/, "$2");
	if (!version) throw new UnsupportedLockfileError("This pnpm-lock.yaml has no lockfileVersion.");
	const major = Number.parseInt(version, 10);
	if (major !== 6 && major !== 9) {
		throw new UnsupportedLockfileError(
			`pnpm lockfile version ${version} is not supported; Guard reads versions 6 and 9 (pnpm 8 and later).`,
		);
	}

	const packages = new PackageSet();
	let inPackages = false;
	for (const line of lines) {
		if (line === "") continue;
		if (line[0] !== " ") {
			// A top-level key. `packages: {}` has no entries, so it does not open the section.
			inPackages = /^packages:\s*$/.test(line);
			continue;
		}
		if (!inPackages) continue;
		let key = entryKey(line);
		if (key === null) continue;
		if (major === 6) {
			// Version 6 keys registry packages as "/name@version", with peers in parentheses;
			// anything else (github.com/…, file:…) did not come from the registry.
			if (!key.startsWith("/")) continue;
			key = key.slice(1);
		}
		const peers = key.indexOf("(");
		if (peers !== -1) key = key.slice(0, peers);
		const parts = splitNameAndVersion(key);
		if (parts) packages.add(...parts);
	}
	return { format: "pnpm", version, packages: packages.sorted() };
}

const npmLock = v.object({
	lockfileVersion: v.pipe(v.number(), v.safeInteger()),
	packages: v.optional(
		v.pipe(
			v.unknown(),
			v.check((value) => !Array.isArray(value)),
			v.record(
				v.string(),
				v.pipe(
					v.unknown(),
					v.check((value) => !Array.isArray(value)),
					v.object({
						name: v.optional(v.string()),
						version: v.optional(v.string()),
						resolved: v.optional(v.string()),
						link: v.optional(v.boolean()),
					}),
				),
			),
		),
	),
});

/** Where a package came from when it was not a registry: git, GitHub tarballs, local paths. */
const NOT_A_REGISTRY = /^(?:git[+:]|github:|file:|https:\/\/codeload\.github\.com\/)/;

const NODE_MODULES = "node_modules/";

export function parseNpmLock(text: string): Lockfile {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		throw new UnsupportedLockfileError("This npm lockfile is not valid JSON.");
	}
	const parsed = v.safeParse(npmLock, json);
	if (!parsed.success) {
		throw new UnsupportedLockfileError("This file does not look like an npm lockfile.");
	}
	const { lockfileVersion, packages: entries } = parsed.output;
	if (lockfileVersion < 2 || entries === undefined) {
		throw new UnsupportedLockfileError(
			`npm lockfile version ${lockfileVersion} is not supported; npm 7 and later write version 2 or 3.`,
		);
	}

	const packages = new PackageSet();
	for (const [path, entry] of Object.entries(entries)) {
		// "" is the project itself and "packages/web" a workspace member; only what sits under a
		// node_modules folder was installed. A link points at a workspace member.
		const at = path.lastIndexOf(NODE_MODULES);
		if (at === -1 || entry.link || entry.version === undefined) continue;
		if (entry.resolved !== undefined && NOT_A_REGISTRY.test(entry.resolved)) continue;
		// An alias ("my-react": "npm:react@18.3.1") keeps the real name in `name`.
		packages.add(entry.name ?? path.slice(at + NODE_MODULES.length), entry.version);
	}
	return { format: "npm", version: String(lockfileVersion), packages: packages.sorted() };
}

const bunLock = v.object({
	lockfileVersion: v.pipe(v.number(), v.safeInteger()),
	// Each value is a tuple whose first item is "name@version". What follows depends on where the
	// package came from, and none of it is needed here.
	packages: v.pipe(
		v.unknown(),
		v.check((value) => !Array.isArray(value)),
		v.record(v.string(), v.tupleWithRest([v.string()], v.unknown())),
	),
});

/** The newest version of the text lockfile there is, which Bun 1.5 writes. The first was 0. */
const MAX_BUN_LOCK_VERSION = 3;

/**
 * A string, which is kept whole, or a comma between a value and the end of its list. A comma with no
 * value before it stays, so that JSON.parse refuses the file. A string that never ends is taken to
 * the end of the file, which keeps the time in line with the file's size.
 */
const STRING_OR_TRAILING_COMMA = /("[^"\\]*(?:\\[\s\S][^"\\]*)*"?)|,(?<![[{,]\s*,)(?=\s*[}\]])/g;

export function parseBunLock(text: string): Lockfile {
	let json: unknown;
	try {
		// Bun writes JSON with trailing commas.
		json = JSON.parse(text.replace(STRING_OR_TRAILING_COMMA, (_, string) => string ?? ""));
	} catch {
		throw new UnsupportedLockfileError("This bun.lock is not valid.");
	}
	const parsed = v.safeParse(bunLock, json);
	if (!parsed.success) {
		throw new UnsupportedLockfileError("This file does not look like a Bun lockfile.");
	}
	const { lockfileVersion, packages: entries } = parsed.output;
	if (lockfileVersion < 0 || lockfileVersion > MAX_BUN_LOCK_VERSION) {
		throw new UnsupportedLockfileError(
			`Bun lockfile version ${lockfileVersion} is not supported; Guard reads versions 0 to ${MAX_BUN_LOCK_VERSION}.`,
		);
	}

	const packages = new PackageSet();
	for (const [resolution] of Object.values(entries)) {
		// The key is where the package sits ("web/is-number"), or an alias. The resolution has the
		// real name, and a version only when the package came from a registry: a workspace member is
		// "web@workspace:packages/web", and git, tarball and local packages have their address.
		const parts = splitNameAndVersion(resolution);
		if (parts) packages.add(...parts);
	}
	return { format: "bun", version: String(lockfileVersion), packages: packages.sorted() };
}
