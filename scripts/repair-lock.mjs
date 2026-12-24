// Makes the lock of a Dependabot pull request again, from the target branch's own.
//
//   bun run repair:lock 132
//
// Dependabot's updater drops fields from bun.lock that Bun needs, such as `libc`, which tells the
// Linux binaries for glibc and musl apart. A lock that lost them installs, but not everywhere, and
// `bun install` does not put them back. So this starts from the lock on `main`, takes over only
// what the pull request changes in package.json files, and lets Bun work out the rest.
//
// It stops when a package has another version or hash than in the pull request. The result is left
// uncommitted, for a pull request of its own. It pushes nothing and runs no install script.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const LOCK = "bun.lock";

const MOVED = "If main has moved on, let Dependabot rebase the pull request, then try again.";

class Stop extends Error {}

function run(command, args, input) {
	const { status, stdout, stderr, error } = spawnSync(command, args, {
		encoding: "utf8",
		input,
		maxBuffer: 64 * 1024 * 1024,
		windowsHide: true,
	});
	if (error) throw new Stop(`Could not run ${command}: ${error.message}`);
	if (status !== 0) throw new Stop(`${command} ${args[0]} failed:\n${(stderr || stdout).trim()}`);
	return stdout;
}

const git = (...args) => run("git", args);

/** The packages of a lock, read with Bun's own parser since the file is JSON with commas. */
function packagesOf(text) {
	const parse = "console.log(JSON.stringify(Bun.JSONC.parse(await Bun.stdin.text()).packages))";
	return JSON.parse(run("bun", ["-e", parse], text));
}

// An entry is [name@version, …, { fields }, hash]. A workspace package has no hash.
const nameAndHash = (entry) =>
	entry && [
		entry[0],
		...entry
			.slice(1)
			.filter((part) => typeof part === "string")
			.slice(-1),
	];

/** What is wrong with the lock Bun made, as lines to print. */
function problems({ main, proposed, made }) {
	const found = [];
	for (const [key, entry] of Object.entries(proposed)) {
		if (!isDeepStrictEqual(nameAndHash(entry), nameAndHash(made[key]))) {
			found.push(`${key}: ${entry[0]} in the pull request, ${made[key]?.[0] ?? "nothing"} here`);
		}
	}
	for (const [key, entry] of Object.entries(made)) {
		// The updater drops whole packages too, so one that main has as well is no surprise.
		if (proposed[key] || isDeepStrictEqual(nameAndHash(main[key]), nameAndHash(entry))) continue;
		found.push(`${key}: ${entry[0]} is not in the pull request`);
	}
	return found;
}

function repair(number) {
	if (!/^[1-9]\d*$/.test(number ?? "")) {
		throw new Stop("Name the pull request by its number: bun run repair:lock 132");
	}
	process.chdir(git("rev-parse", "--show-toplevel").trim());
	if (git("status", "--porcelain").trim()) throw new Stop("Commit or remove your changes first.");

	git("fetch", "--quiet", "origin", "main");
	const main = git("rev-parse", "FETCH_HEAD").trim();
	if (git("rev-parse", "HEAD").trim() !== main) {
		throw new Stop("Start from the latest main: git switch -c chore/dependencies origin/main");
	}
	git("fetch", "--quiet", "origin", `refs/pull/${number}/head`);
	const head = git("rev-parse", "FETCH_HEAD").trim();
	const base = git("merge-base", main, head).trim();

	const changed = git("diff", "--name-only", base, head).trim().split("\n").filter(Boolean);
	const manifests = changed.filter((path) => /(^|\/)package\.json$/.test(path));
	const others = changed.filter((path) => path !== LOCK && !manifests.includes(path));
	if (others.length > 0) throw new Stop(`#${number} changes other files too: ${others.join(", ")}`);
	if (manifests.length === 0) throw new Stop(`#${number} changes no package.json.`);

	const before = readFileSync(LOCK, "utf8");
	const patch = git("diff", "--binary", base, head, "--", ...manifests);
	try {
		try {
			run("git", ["apply"], patch);
		} catch (error) {
			throw new Stop(`${error.message}\n${MOVED}`);
		}
		run("bun", ["install", "--lockfile-only", "--ignore-scripts"]);
		const made = packagesOf(readFileSync(LOCK, "utf8"));
		const proposed = packagesOf(git("show", `${head}:${LOCK}`));
		const found = problems({ main: packagesOf(before), proposed, made });
		if (found.length > 0) {
			throw new Stop(
				`The lock Bun made differs from #${number}:\n  ${found.join("\n  ")}\n` + MOVED,
			);
		}
		const back = Object.keys(made).filter((key) => !proposed[key]);
		console.log(`${LOCK} is made again: ${Object.keys(made).length} packages, as in #${number}.`);
		if (back.length > 0) console.log(`Missing in #${number}, and back: ${back.join(", ")}`);
		console.log("Next: bun install, bun run verify, then commit.");
	} catch (error) {
		// The checkout was clean, so these files hold nothing but what this script wrote.
		git("checkout", "--quiet", "HEAD", "--", LOCK, ...manifests);
		throw error;
	}
}

try {
	repair(process.argv[2]);
} catch (error) {
	if (!(error instanceof Stop)) throw error;
	console.error(error.message);
	process.exitCode = 1;
}
