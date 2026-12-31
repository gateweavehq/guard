# Conventions

## Where code goes

`packages/scan` talks to Cloudflare, GitHub and OSV with nothing but `fetch`, so it is tested in
Node against recorded answers. Keep Worker bindings, D1 and sealing out of it: `apps/web` opens a
token, passes it in, and writes what comes back (`apps/web/src/server/connections/`). The Worker
reaches the three services through `CLOUDFLARE_API_URL`, `GITHUB_API_URL` and `OSV_API_URL` when
they are set, which is how its tests serve recorded answers (`apps/web/test/upstreams.ts`). Add
another package only when code stands on its own the same way, not before.

Wrangler commands that use the build output (`deploy`, `versions upload`, `preview`) must run
from the repository root, where the build leaves its pointer next to `wrangler.jsonc`. Use
`bun run wrangler …`, which does that.

## Code style

- TypeScript is strict, with `noUncheckedIndexedAccess`. Avoid `any` and non-null assertions.
- Biome formats: tabs, 100 columns, double quotes. Don't hand-format; run `bun run format`.
- Validate untrusted input at the boundary with zod. Inside, trust the types.
- Prefer `#private` fields, named exports and small modules. Default exports only where a
  framework requires them.
- Comments explain why, not what. Match the tone and density of the file you are editing.
- User-facing strings of a screen live in one object near the top of its module (`TEXT`), and
  dates and numbers are formatted with `Intl` (`apps/web/src/lib/dates.ts`, `numbers.ts`), so a
  screen can be translated later without an i18n library and without hunting for its words. New
  screens do this; the ones that came from Mail still have theirs inline.
- Generated files are not edited by hand: `routeTree.gen.ts`, `worker-configuration.d.ts`,
  `apps/web/src/server/db/auth-schema.ts` (`bun run --cwd apps/web auth:schema`), and
  everything under `apps/web/migrations/` except custom migrations
  (`drizzle-kit generate --custom`, such as `0001_owner_triggers.sql`).
- Dependencies are pinned to exact versions. Shared ones go in `workspaces.catalog`
  of the root `package.json`, and a new version must be 3 days old
  ([docs/bun.md](bun.md#changing-dependencies)). `drizzle-orm` stays on 0.45 while 1.0 is a release candidate.
  Moving later is its own change: Wrangler reads 1.0's folder per migration through
  `migrations_pattern`, but the names each D1 has recorded and the tests' migration loader would
  have to follow.
- UI code copied into the repository (components, blocks, hooks) must come from an MIT or
  Apache-2.0 source, such as shadcn/ui, Magic UI or SmoothUI. Note the source and keep its
  copyright notice in a comment at the top of the file. Paid or restricted kits (Aceternity UI,
  shadcn.io blocks, shadcnstudio Pro) cannot ship in an AGPL repository.

## Code shared with the other Gateweave products

Auth, rate limiting, email, the deployment's sign-up rules, the Worker test harness and the UI
primitives came from [gateweavehq/mail](https://github.com/gateweavehq/mail) and
[gateweavehq/agents](https://github.com/gateweavehq/agents), which took them from
[gateweavehq/track](https://github.com/gateweavehq/track), and are owned here now, the way
shadcn/ui components are. When you fix a bug in one of them, check whether the others have the
same bug, especially in auth and rate limiting. They become shared packages only when it is worth
the cost. Files listed in `shared-parts.json` are copies: change them at their source.

## Testing

- Test behavior through public APIs, not internals.
- `apps/web` has unit tests in `src/` and Worker tests in `test/`. The Worker tests build the app
  and run it in workerd through Miniflare, with every outbound request failing as a deployed
  Worker's request to its own hostname does; see `test/guard-worker.ts`. Cloudflare, GitHub and
  OSV are stand-ins with answers shaped as the real ones, and tests change their state between
  scans (`test/upstreams.ts`, `test/connections-world.ts`); the hourly scan is run with
  `runScheduled(isolate, "0 * * * *")`.
- `apps/web/e2e` holds the browser tests (Playwright, against the production build, on port 4762;
  `GUARD_E2E_PORT` moves it). Run them with `bun run --cwd apps/web test:e2e`. They are
  not part of `bun run verify`. Also check a page you changed in a browser (`run-locally`).
- Every bug fix gets a test that fails without the fix. Never weaken or skip a test to make a
  change pass.
