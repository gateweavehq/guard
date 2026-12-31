# AGENTS.md

Gateweave Guard is security in one place for teams on Cloudflare: it reads Security Insights, zone
settings and activity, and repository lockfiles, and turns problems into findings. It is one
Worker (`apps/web`: UI, auth, D1) plus `packages/scan`, which reads the outside services with `fetch`.

Read [docs/architecture.md](docs/architecture.md) before changing auth, sign-up rules, connections,
sealing, scans or how D1 is asked, and [docs/conventions.md](docs/conventions.md) before writing code.

## Commands

Node.js 26 (`.node-version`; 22+ works) and Bun 1.5. Run from the repository root.

| Command             | Purpose                                             |
| ------------------- | --------------------------------------------------- |
| `bun install`       | Install dependencies                                |
| `bun run doctor`    | Check the toolchain and setup                       |
| `bun run dev:setup` | One time: create `.dev.vars`, migrate the local D1  |
| `bun run dev`       | Run on http://localhost:4760                        |
| `bun run check`     | Lint, format and shared-copy check                  |
| `bun run format`    | Fix most lint and format findings                   |
| `bun run typecheck` | Type-check every package                            |
| `bun run test`      | Unit, Worker and script tests                       |
| `bun run build`     | Production build                                    |
| `bun run verify`    | Check, typecheck, test and build: run before "done" |

One package: `bun run --cwd apps/web test`. Browser tests (not in `verify`, CI runs them):
`bun run --cwd apps/web test:e2e`, on port 4762 (`GUARD_E2E_PORT` moves it).

## Invariants

Breaking one breaks users' data or security, usually silently. Read the full text in
[docs/invariants.md](docs/invariants.md) before touching what one covers.

1. **Guard only reads.** It never changes anything in a connected account or repository.
2. **Tokens are sealed at rest** and never logged, returned or shown again.
3. **Traffic is stored as aggregates only.** No IP address, user agent, path, rule expression or
   audit-log actor is stored or logged.
4. **Workspaces are private.** Check membership in every server function; others get "not found".
5. **Server code never reaches the browser bundle.**
6. **One Better Auth instance is kept per isolate, once its setup has finished.**
7. **Admin rights are granted, never assumed** (`isAdminRole`).
8. **A workspace keeps an owner**, enforced in the database too.
9. **One account runs the deployment**, and sign-up follows its rules.
10. **Migrations are append-only** and generated (`.claude/skills/schema-change/SKILL.md`).
11. **Secrets stay local.** Never commit `.dev.vars` or print it.
12. **A statement's text holds no value.** Ask D1 only through `createDb`.

## How a change lands, ships and goes back

- `main` is protected: a pull request with a green `check`, squash or rebase merged. Branch as
  `feat/…`, `fix/…`, `docs/…` or `chore/…`, and fill in the pull request template
  (`.claude/skills/open-pull-request/SKILL.md`).
- Every green build of `main` deploys to staging (`guard-staging.gateweave.com`).
- A maintainer releases: adds the version to `CHANGELOG.md` and publishes a GitHub release, which
  deploys that tag to `guard.gateweave.com`.
- To go back, revert through a pull request, then release again. Deploys apply D1 migrations and a
  revert does not undo them, so old code must be able to run on the new schema.

## What waits for the owner

Merging, publishing a release, deploying, and changing Gateweave Cloud's secrets, settings or
legal texts. Do not do these unless a maintainer asks.

## Traps

- Always `bun run <script>`: `bun test` and `bun build` are Bun's own commands and skip our setup.
- Run Wrangler as `bun run wrangler …`: the build leaves its pointer at the repository root.
- Bindings are not inherited between Wrangler environments: add one at the top level and in both
  `staging` and `cloud` (`apps/web/test/wrangler-config.test.ts` checks them).
- A new `node:test` file in `scripts/` must be named in the root `test` script, or it never runs
  (`scripts/test-files.test.mjs` fails).
- Some files are copies from other products and `check` fails when one changes here
  (`shared-parts.json`, `scripts/shared-parts.mjs`).
- A dependency version must be 3 days old, and a frozen install does not check that
  ([docs/bun.md](docs/bun.md#changing-dependencies)).
- Ports are 476x. Never pick one in the 3000s.

## How we build

- Make the smallest change that fixes the cause. Every bug fix gets a test that fails without it;
  never weaken or skip a test.
- [Conventional Commits](https://www.conventionalcommits.org), with the reason in the body. Pull
  requests leave `CHANGELOG.md` alone.
- Commits, pull requests and comments carry no AI attribution: no `Co-authored-by` trailer naming
  an AI and no "Generated with" line. No session link either, in these or in release notes.
- Playbooks in `.claude/skills/`: `schema-change`, `run-locally`, `open-pull-request`.
