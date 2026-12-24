// Brings a copy of Guard made with the Deploy button up to a release of this repository.
//
//   git remote add upstream https://github.com/gateweavehq/guard.git   (once)
//   git fetch upstream
//   git show upstream/main:scripts/update-copy.mjs | node --input-type=module
//   git push
//
// Run that way it works from any old copy, even one from before this file existed. It takes the
// latest release; `node --input-type=module - --to v1.2.3` takes that one instead.
//
// A plain `git pull upstream main` cannot do this. The button makes the copy in one new commit,
// with no history in common with this repository, and changes a few files: the names in
// wrangler.jsonc and package.json, and no workflows. So this is a three-way merge from the release
// named in the copy's CHANGELOG.md: what the copy changed stays, what the release changed comes
// in, and the result is one commit on top of the copy. Nothing is pushed.
//
// This file has no shebang and only ASCII: Windows PowerShell starts piped text with a byte order
// mark, which is harmless before a comment and a syntax error before a shebang.

import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const UPSTREAM_URL = "https://github.com/gateweavehq/guard.git";
const OWN_REPOSITORY = /gateweavehq\/guard(\.git)?\/?$/;
const RELEASE = /^v\d+\.\d+\.\d+$/;
const WORKFLOWS = ".github/workflows";
const DEPENDABOT = ".github/dependabot.yml";
// Kept apart from the copy's own tags, which may share these names.
const RELEASES = "refs/guard-upstream/tags";
// Every git command here reads replacements from this place and no other. So a copy's own stay out
// of it, and a run that stops halfway leaves nothing the copy's own commands would see. Git's source
// supports this but its manual does not name it. A git that ignored it would use its default place,
// where an update still works, and stops rather than write over a replacement of the copy's own.
const REPLACEMENTS = "refs/guard-upstream/replace/";
process.env.GIT_REPLACE_REF_BASE = REPLACEMENTS;

function stop(message) {
	console.error(message);
	process.exit(1);
}

function attempt(...args) {
	const result = spawnSync("git", args, { encoding: "utf8" });
	return { ok: result.status === 0, out: result.stdout.trim(), err: result.stderr.trim() };
}

function git(...args) {
	const result = attempt(...args);
	if (!result.ok) stop(`git ${args[0]} failed: ${result.err}`);
	return result.out;
}

const lines = (text) => (text ? text.split("\n").map((line) => line.trim()) : []);

function compareReleases(a, b) {
	const [x, y] = [a, b].map((tag) => tag.slice(1).split(".").map(Number));
	for (let i = 0; i < 3; i++) {
		if (x[i] !== y[i]) return x[i] - y[i];
	}
	return 0;
}

/** The release a copy is on, from the newest entry of its changelog. */
function currentRelease(ref = "HEAD") {
	const changelog = attempt("show", `${ref}:CHANGELOG.md`);
	const match = changelog.ok && /^## \[(\d+\.\d+\.\d+)\]/m.exec(changelog.out);
	if (!match) stop("CHANGELOG.md names no release, so this does not look like a copy of Guard.");
	return `v${match[1]}`;
}

const JSON_STRING = /"(?:[^"\\]|\\.)*"/.source;
const COMMENT = new RegExp(`(${JSON_STRING})|//[^\\n]*|/\\*[\\s\\S]*?\\*/`, "g");
const TRAILING_COMMA = new RegExp(`(${JSON_STRING})|,(\\s*[}\\]])`, "g");

/** wrangler.jsonc as data, so that nothing in a comment can pass for a setting. */
function readConfig(text) {
	return JSON.parse(
		text
			.replace(COMMENT, (_, string) => string ?? "")
			.replace(TRAILING_COMMA, (_, string, close) => string ?? close),
	);
}

class DuplicateBinding extends Error {}

/**
 * What a deploy reaches, each with the binding the code reaches it by: a change here would look
 * like lost data. Only the top level, because a release's own environments are nothing to a copy.
 */
function resources(wrangler) {
	const config = readConfig(wrangler);
	const bindings = new Set();
	for (const { binding } of config.d1_databases ?? []) {
		if (bindings.has(binding))
			throw new DuplicateBinding("Duplicate D1 binding in wrangler.jsonc.");
		bindings.add(binding);
	}
	return [
		`worker ${config.name}`,
		...(config.d1_databases ?? []).map(
			({ binding, database_name, database_id }) =>
				`database ${binding} ${database_name ?? ""} ${database_id ?? ""}`,
		),
	];
}

/** A release may bring a copy more, which the deploy makes. What the copy has must stay. */
function keepsResources(before, after) {
	const kept = new Set(resources(after));
	return resources(before).every((resource) => kept.has(resource));
}

/**
 * Puts the lines a copy rewrote onto a newer file, or null when that is not all the copy did, a
 * line it rewrote is no longer there, or that line appears more than once in either file, where
 * nothing says which of them the copy meant.
 */
function rewriteLines(base, ours, theirs) {
	const [from, to, release] = [base, ours, theirs].map((text) => text.split("\n"));
	if (from.length !== to.length) return null;
	const once = (all, line) =>
		all.indexOf(line) !== -1 && all.indexOf(line) === all.lastIndexOf(line);
	const result = [...release];
	for (let i = 0; i < from.length; i++) {
		if (from[i] === to[i]) continue;
		if (!once(from, from[i]) || !once(release, from[i])) return null;
		result[release.indexOf(from[i])] = to[i];
	}
	return result.join("\n");
}

const root = attempt("rev-parse", "--show-toplevel");
if (!root.ok) stop("Run this inside your copy of Guard.");
process.chdir(root.out);

// Check the index against the original copy before committing a manual resolution.
// This also works from stdin on old copies. Do not fetch, stage or reset anything.
if (process.argv.slice(2).includes("--check-staged")) {
	const [, , flag, release] = process.argv;
	if (flag !== "--check-staged" || process.argv.length !== 4 || !RELEASE.test(release ?? "")) {
		stop("Use --check-staged with the target release, such as v1.2.3.");
	}
	if (git("diff", "--name-only", "--diff-filter=U")) stop("There are unresolved files.");
	if (git("diff", "--name-only")) stop("Review unstaged changes first.");
	if (!attempt("diff", "--cached", "--check").ok) {
		stop("Run git diff --cached --check and fix conflict markers or whitespace errors.");
	}
	if (currentRelease("") !== release || compareReleases(currentRelease(), release) >= 0) {
		stop("The staged CHANGELOG.md must advance the copy to the requested release.");
	}
	let preserved;
	try {
		preserved = keepsResources(git("show", "HEAD:wrangler.jsonc"), git("show", ":wrangler.jsonc"));
	} catch (error) {
		if (error instanceof DuplicateBinding) stop(error.message);
		stop("Cannot read wrangler.jsonc. Review it before committing.");
	}
	if (!preserved) stop("Restore the copy's Worker and database settings in wrangler.jsonc.");
	console.log(
		`The staged ${release} keeps the copy's Worker and databases. Review the diff before committing.`,
	);
	process.exit(0);
}

const toIndex = process.argv.indexOf("--to");
const requested = toIndex === -1 ? null : process.argv[toIndex + 1];
if (toIndex !== -1 && !RELEASE.test(requested ?? "")) stop("--to takes a release, such as v1.2.3.");

const origin = attempt("config", "--get", "remote.origin.url");
if (origin.ok && OWN_REPOSITORY.test(origin.out)) {
	stop("This is Guard's own repository, not a copy: git pull is all it needs.");
}
if (git("status", "--porcelain", "--untracked-files=no")) {
	if (existsSync(git("rev-parse", "--git-path", "SQUASH_MSG"))) {
		stop(
			"An update is in progress. Review git status. Finish resolving files and run --check-staged with the target release.",
		);
	}
	stop("You have uncommitted changes. Commit them or put them aside first.");
}

const upstream = attempt("config", "--get", "remote.upstream.url");
if (!upstream.ok) git("remote", "add", "upstream", UPSTREAM_URL);
else if (
	!/^https:\/\/github\.com\/gateweavehq\/guard(?:\.git)?\/?$|^git@github\.com:gateweavehq\/guard(?:\.git)?\/?$|^ssh:\/\/git@github\.com\/gateweavehq\/guard(?:\.git)?\/?$/.test(
		upstream.out,
	)
) {
	stop(
		"The upstream remote is not gateweavehq/guard. Set it to https://github.com/gateweavehq/guard.git and run this script again.",
	);
}
git("fetch", "--quiet", "--no-tags", "upstream", `+refs/tags/*:${RELEASES}/*`);

const releases = lines(git("for-each-ref", "--format=%(refname:lstrip=3)", RELEASES))
	.filter((tag) => RELEASE.test(tag))
	.sort(compareReleases);
const target = requested ?? releases.at(-1);
if (!target || !releases.includes(target)) stop(`Upstream has no release ${target ?? ""}.`.trim());

const current = currentRelease();
if (!releases.includes(current)) stop(`Upstream has no release ${current} to start from.`);
const order = compareReleases(current, target);
if (order === 0) {
	console.log(`Already on ${target}.`);
	process.exit(0);
}
if (order > 0) stop(`This copy is on ${current}, which is newer than ${target}.`);

// The installed tag may be on a release branch that was squash-merged. Give both
// sides the exact installed release as their parent, not an earlier common ancestor.
// The temporary target commit is never referenced by a branch or by the copy's history.
const base = git("rev-parse", `${RELEASES}/${current}^{commit}`);
const tree = git("rev-parse", `${RELEASES}/${target}^{tree}`);
const incoming = git("commit-tree", tree, "-p", base, "-m", `Update ${current} to ${target}`);
const head = git("rev-parse", "HEAD");
// What a run that stopped halfway left, by its full name so that it can be nothing else.
attempt("update-ref", "-d", `${REPLACEMENTS}${head}`);
// A checkout of the tag already has the right ancestry. Never graft it onto itself.
if (head !== base) git("replace", "--graft", head, base);
const merge = attempt("merge", "--squash", incoming);
if (head !== base) git("replace", "--delete", head);
if (!merge.ok && !git("diff", "--name-only", "--diff-filter=U")) {
	stop(`git merge failed: ${merge.err || merge.out}`);
}

// The button leaves workflows out of a copy, so new and changed ones of ours stay out too. They
// would run our CI on the copy, and pushing them takes a token with the workflow scope. The guide
// suggests deleting Dependabot's file from a copy, so that stays out as well once it has gone.
const kept = new Set(lines(git("ls-tree", "-r", "--name-only", head, "--", WORKFLOWS, DEPENDABOT)));
for (const file of new Set(lines(git("ls-files", "--", WORKFLOWS, DEPENDABOT)))) {
	if (!kept.has(file)) git("rm", "--force", "--quiet", "--", file);
}

// A copy made between releases has changelog lines that the next release rewrites. The file is only
// our record of releases, so a conflict there is not worth stopping for: the release's version wins.
// Nothing else is taken this way, since a copy can have a reason to change any other file.
const changelogConflict = lines(git("diff", "--name-only", "--diff-filter=U")).includes(
	"CHANGELOG.md",
);
if (changelogConflict) git("checkout", incoming, "--", "CHANGELOG.md");

// The button rewrites lines of wrangler.jsonc that sit beside lines our releases change, which
// git calls a conflict though nothing really is one. Where the copy only rewrote lines, those go
// onto the release's file.
if (lines(git("diff", "--name-only", "--diff-filter=U")).includes("wrangler.jsonc")) {
	const merged = rewriteLines(
		git("show", `${RELEASES}/${current}:wrangler.jsonc`),
		git("show", `${head}:wrangler.jsonc`),
		git("show", `${RELEASES}/${target}:wrangler.jsonc`),
	);
	if (merged !== null) {
		writeFileSync("wrangler.jsonc", `${merged}\n`);
		git("add", "--", "wrangler.jsonc");
	}
}

const conflicts = lines(git("diff", "--name-only", "--diff-filter=U"));
if (conflicts.length > 0) {
	stop(
		[
			`Updating from ${current} to ${target} left conflicts with what this copy changed:`,
			...conflicts.map((file) => `  ${file}`),
			"",
			"Resolve those files. Keep this copy's Worker and database settings in wrangler.jsonc.",
			"Stage only the files you resolved with git add -- followed by their paths.",
			"Review git diff --cached, then check the staged update:",
			`  git grep -q -F -e --check-staged upstream/main -- scripts/update-copy.mjs && git show upstream/main:scripts/update-copy.mjs | node --input-type=module - --check-staged ${target}`,
			"Silence is not success. If the checker is missing, fetch upstream main and retry.",
			`Only after seeing "The staged ${target} keeps the copy's Worker and databases" and reviewing the diff, run:`,
			`  git commit -m "chore: update Guard to ${target}"`,
			"To abandon instead, save your work first. git reset --hard discards all tracked edits, including your resolution.",
		].join("\n"),
	);
}

let sameResources;
try {
	sameResources = keepsResources(
		git("show", `${head}:wrangler.jsonc`),
		git("show", ":wrangler.jsonc"),
	);
} catch (error) {
	git("reset", "--hard", "--quiet");
	if (error instanceof DuplicateBinding) stop(error.message);
	stop("wrangler.jsonc could not be read, so nothing was changed.");
}
if (!sameResources) {
	git("reset", "--hard", "--quiet");
	stop(
		"The update would point wrangler.jsonc at another Worker or database, so nothing was changed.",
	);
}

git("commit", "--quiet", "-m", `chore: update Guard to ${target}`, "-m", `From ${current}.`);
console.log(
	[
		`Updated from ${current} to ${target}, in one commit. Nothing has been pushed.`,
		...(changelogConflict
			? ["CHANGELOG.md conflicted, so it is now the release's. Yours is in HEAD~1."]
			: []),
		"",
		"Read CHANGELOG.md and review the commit and deployment settings:",
		"  git show --stat HEAD",
		"  git diff HEAD~1 HEAD -- wrangler.jsonc",
		"Only run git push when ready. Workers Builds applies migrations and deploys the update.",
	].join("\n"),
);
