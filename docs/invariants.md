# Invariants

These are load-bearing. Breaking one breaks users' data or security, usually silently.

1. **Guard only reads.** Whatever it connects to, a Cloudflare account or a repository, it asks
   for the least access that reads, and it never changes a setting, a rule or a file there by
   itself. A change to either is made by a person, or by an agent a person asked, in another
   product.
2. **Tokens are sealed at rest and never logged or shown again.** A credential for an account or a
   repository is encrypted before it is written (`apps/web/src/server/secrets.ts`, under
   `SECRETS_KEY`; without a usable key connecting is refused), opened only inside a scan or a
   check, and pages see at most its last four characters (`token_hint`). Never log one, return one
   or put one in an error, and never store one anywhere but `connection.token_sealed`.
3. **Traffic data is stored as aggregates only.** Counts by rule, action, country, host and time
   (`traffic_count`). Never an IP address, a user agent or a request path, however briefly, never in
   a log and never in a query: `packages/scan/src/traffic.ts` names the few fields it asks Cloudflare
   for, and two tests fail if one that identifies a visitor appears.
   **A rule's expression is never stored either.** Protection reads a zone's custom WAF rules, and an
   expression can hold the customer's own secrets (a header value, an address in a skip rule). It is
   left out of the schemas in `packages/scan/src/protection.ts`, so it is stripped at the boundary,
   and no column holds it; tests fail if one is stored, returned or shown.
   **Nor is who changed an account.** The audit log's actor email, address, user agent and names,
   the request's path and its bodies are never parsed into what is kept
   (`packages/scan/src/audit-log.ts`), stored or logged; tests fail if one is.
4. **Workspaces are private.** Every server function that reads or changes workspace data checks
   the caller's membership in D1 first (`currentMember` in `apps/web/src/server/access.ts`, or
   `findMembership` for `/mcp`, which takes an OAuth access token and never a session cookie).
   Non-members get the same "not found" as a missing workspace.
5. **Server code never reaches the browser bundle.** In server functions, import server modules
   dynamically inside the handler, as `apps/web/src/lib/session.ts` does.
6. **One Better Auth instance is kept per isolate, built on first use and kept once its setup has
   finished** (`getAuth()`). workerd forbids I/O in global scope, and `test/startup-logs.test.ts`
   fails if a cold start logs an error. It also settles a promise only in the request that made
   it, so an instance kept earlier would fail every request after one cancelled during its setup.
7. **Admin rights are granted, never assumed.** What only owners and admins may do is decided
   with `isAdminRole` (`apps/web/src/lib/roles.ts`), which names the roles that may. Never compare
   a role with `member`: a role added later would be an admin without anyone granting it.
8. **A workspace keeps an owner**, in the database as well as in the endpoints: two triggers on
   `member` (`apps/web/migrations/0001_owner_triggers.sql`) refuse the change that would leave
   none.
9. **One account runs the deployment, and sign-up follows its rules.** The first account owns it.
   While sign-up is closed, an account needs the owner's list or an invitation, in the hook
   (`mayMakeAccount`) and in the database (`user_needs_a_way_in`), and the owner's account stays
   (`deployment_keeps_its_owner`). Everything under `/deployment/` is the owner's alone and asks for
   a recent sign-in. See "Who owns a deployment" in `docs/architecture.md`.
10. **Migrations are append-only.** Generate them with Drizzle Kit and commit them. Never edit a
    migration that has been merged. Follow `.claude/skills/schema-change/SKILL.md`.
11. **Secrets stay local.** Never commit `.dev.vars` or print its contents.
12. **A statement's text holds no value.** Everything that asks D1 goes through `createDb`, which
    logs a failed statement's text and throws an error without it ("When a query of D1 fails" in
    `docs/architecture.md`), for what is asked of the binding through `db.$client` as well. So
    values are bound: no `sql.raw` and no hand-written statement with anything in its text but the
    code's own words, and nothing reaches `env.DB` but through `createDb`. Never read a database
    error's message to decide an answer, and never show or log Drizzle's own error or D1's. An
    answer that depends on a trigger having refused asks `refusedBy`, one that depends on a
    unique index asks `refusedByUnique`, and a trigger that refuses with new words is added to
    `REFUSALS`, all in `apps/web/src/server/db/query-failure.ts`. A failure that is neither is
    never answered as if it were.
