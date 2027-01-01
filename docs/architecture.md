# Architecture

How Gateweave Guard is built today, and the shape it is planned to take. This file changes with
the code.

## What exists

One Worker (`apps/web`), the same shape as Gateweave Track, Gateweave Agents and Gateweave Mail:

- **TanStack Start** renders pages on the server and hydrates them in the browser. Server
  functions are the API: each one checks the session and, for workspace data, the caller's
  membership before doing anything.
- **Better Auth** owns accounts, sessions, workspaces (its organizations), members, roles and
  invitations, stored in **D1**. Each isolate keeps one Better Auth instance, built on first
  use, because workerd forbids I/O in global scope, and kept once its setup has finished. It can
  also sign people in through an OpenID
  Connect provider, and through GitHub: see "Signing in through a provider" below.
- **Rate limits** on sign-in, password reset, invitations and email are counted in a
  `RateLimiter` Durable Object per client address or recipient, so they hold across isolates and
  locations. Everything else is limited in memory per isolate. Every Worker reaches another zone
  from one address, `2a06:98c0:3600::103`, so a request with that address and a `cf-worker` header
  is counted by the zone it names, which Cloudflare sets and a sender cannot change
  (`workers-address.ts`). Better Auth counts a request before anything in it can step in, so the
  request is changed before it gets there.
- **Email** goes through Cloudflare Email Service when `EMAIL_FROM` is set: password reset,
  verification, invitations, and the alerts and weekly summary of "Notifications" below. Without
  it, invitations are links to share and nothing else is sent.
- **What is past its time** goes once a day, on a Cron Trigger every deployment inherits from
  `wrangler.jsonc` (`apps/web/src/server/db/prune.ts`). Better Auth removes a session or a
  verification only when something looks it up, so those nobody comes back for would otherwise
  stay, with the address and browser a session holds, an assistant's expired tokens with the person
  who approved them, and invitations with the address they were sent to. It also removes apps that
  registered themselves and were never allowed (see "MCP"). The privacy policy states the rest, so a
  change there is a change to it.
- **Security headers** go on every answer, and a page also gets a policy that names its scripts by
  a nonce of that response (`security-headers.ts`). Nothing is framed and no host is allowed by
  default; a member's picture may come from GitHub or the sign-in provider's own host.
- **Origin checks.** A request that changes something from a browser must carry this deployment's
  own `Origin`, which Better Auth checks for its routes.

What a workspace shows today is the shell and no more: a page each for **Findings** and
**Connections**, **Settings** (members, invitations, the workspace itself) and, for whoever runs
the deployment, **Server**. A workspace with nothing connected says so, and a workspace with
connections and nothing wrong says "No open findings." Guard reads from a Cloudflare account
or a repository only once an admin has connected it: see the next section.

### Connections, scans and findings

An owner or admin connects a **Cloudflare account** (its id and an account API token) or a **GitHub
repository** (`owner/name` and a fine-grained token). Everyone in the workspace sees the connections
and findings, without tokens. Guard only reads: it asks for the least access that reads (Account ›
Security Center Insights › Read, with Zone › Security Center Insights › Read and Zone › Analytics ›
Read on all the account's zones; Contents: Read-only on one repository), and nothing in it changes a
setting, a rule or a file. The endpoints are `/api/connections/<workspace>` and
`/api/findings/<workspace>` (`apps/web/src/server/connections/`), the pages are the Connections and
Findings screens, and the schemas both agree on are in `apps/web/src/lib/connection-schemas.ts`.

- **Every request asks first.** A change needs the app's own `Origin`, a session, and
  `isAdminRole` for the member's role; a non-member gets the same "not found" as a missing
  workspace. Input is checked with zod at the boundary: a Cloudflare account id is 32 hex
  characters, a repository goes through `parseRepositoryName`, a token is 20 to 400 printable
  characters without spaces, and a reason for dismissing is at most 200.
- **A token is checked before it is kept.** Cloudflare: one `listInsights` call, where a refusal
  names the permission Account › Security Center Insights › Read (Guard cannot read a Cloudflare
  token's own permissions, so a call that needs it is the only proof). The zone permission can't be
  proved this way: a token without it is accepted, and Cloudflare then answers with the account's
  own insights only, leaving out those of its zones (measured on 2026-11-14: 29 of an account's 111
  active insights, and none of its 4 critical ones). So the form asks for the permissions in words,
  and a scan that is sent no insight about any zone, resolved and dismissed ones included, keeps the
  open findings about zones: the connection says `zones_unseen`, until a zone is named again or the
  findings are dismissed.
  The zone permission for Analytics is proved: the check also lists the account's zones and, when
  one is active, asks it a small real GraphQL question (`probeTraffic`), and a refusal there names
  Zone › Analytics › Read. GitHub: `getRepository`, then
  `branchHead`, which proves Contents read; the repository's id is kept, since a rename keeps it. A
  workspace has up to 50 connections (checked in the endpoint, held by the trigger
  `connection_is_capped` in `0004_connection_cap.sql`), each target once, and a repository once
  however its name is written (`connection_repository_unique`). Checking tokens is rate limited per
  workspace (20 at once, refilling over an hour), since each goes to a third party.
- **A token is sealed** (`secrets.ts`, `secrets-key.ts`, ported from Gateweave Mail). `SECRETS_KEY`
  is 32 random bytes; each use gets its own AES-256-GCM key by HKDF from it and the workspace's id,
  and the connection's id is the additional data (`connection/<id>/token`), so a sealed token copied
  into another row or workspace does not open. A seal is `v2.<key id>.<iv>.<data>`; the key id is a
  keyed digest of the key, so a seal names the key that opens it. `SECRETS_KEY_PREVIOUS` only opens.
  After the key changes, the daily run seals each token again under the new key
  (`reseal-secrets.ts`: up to 500 a run, in pages so tokens that open with neither key never hold up
  the rest, each written only if it is still the value that was read), and logs `secrets:` with
  both key ids, counts and whether rotation has settled. With a previous key set, a run settles
  when it reseals nothing, zero values remain, and Guard first saw this key pair at least an hour
  before the run started. Without a usable `SECRETS_KEY`, connecting is refused with the reason and the page
  says the server is not set up for it. A token is opened only inside a scan or a check, never
  returned: pages get `token_hint`, its last four characters. Nothing logs a token, and
  `packages/scan`'s errors carry the status and no body.
- **A scan reads, then writes in one D1 batch.** Cloudflare: `listInsights`, where an insight that is
  `active` and not `dismissed` in Cloudflare's dashboard is present. GitHub: `scanRepository`, one
  finding per lockfile, package and advisory. Each present problem has a **fingerprint**
  (`insightFingerprint`: account, class and subject; `dependencyFingerprint`: repository id,
  lockfile, package and advisory, without the installed version, so moving to another affected
  version is the same finding). A present finding that is new is inserted; one already known has its
  severity, title, subject, link and last-seen time updated and is **reopened** if it was resolved;
  an open one that is no longer present is **resolved**. What a scan could not see does not count as
  gone: a lockfile Guard cannot read or that is too large keeps its findings as they are, and so does
  a repository GitHub listed only in part. **A dismissed finding stays dismissed whatever a scan
  sees**, until an admin un-dismisses it, and so is kept up to date underneath. When a lockfile is
  gone and another in its folder has the same package and advisory, as after a change of package
  manager, the new finding takes over the dismissal, the Track issue it was filed as and the key
  its source events use (`movedFrom`). A scan that fails
  changes no finding, and records its kind on the connection (`unauthorized`, `forbidden` and
  `not_found` mean it needs attention, and the page says what to fix; `rate_limited` and
  `unavailable` are tried again within the hour; `unreadable` means the stored token no longer
  opens; `unrecorded` is a scan that ran and whose result could not be written, see "When a query
  of D1 fails"). The last 30 scans of a connection are kept, with how many problems were found, new and
  closed.
- **Findings hold what a page shows and nothing of what was read:** the severity, a kind (the
  insight's class, or the advisory's id), the subject (hostname or zone, or `package@versions in
  lockfile`), a title, a link, the fixed version, and when it was first and last seen, resolved and
  dismissed. No insight payload and no lockfile content is stored. The title of a Security Insight
  is Guard's own short English text per class (`server/connections/titles.ts`), since the API
  sometimes sends translation keys; a class Guard has not seen gets its name made readable. Usable
  remediation text is stored as Cloudflare's own. When the API instead sends a dashboard
  translation key, only that key is stored (`finding.remediation_key`); the read model then says in
  Guard's own words that Cloudflare sent no written guidance, points back to the dashboard, shows
  the key as evidence and marks the fallback as Guard's rather than vendor text
  (`server/connections/remediation.ts`). The link is the dashboard URL `packages/scan` builds,
  which can only point at `dash.cloudflare.com`, or the advisory on osv.dev. Removing a connection
  deletes its token, findings and scans at once, by foreign-key cascade.
- **Scans without a Queue.** The hourly Cron Trigger (`0 * * * *`) scans the connections whose
  `next_scan_at` has passed, oldest first, one after another, until it has taken 40, run for five
  minutes or asked D1 700 queries (an invocation has 1,000, and what is sent after the scans needs
  its share), and logs how many waited. A connection whose last scan never finished goes behind the
  others, and while there is one the run sends what waits before it scans. Each scan sets
  the next scan a day ahead (an hour ahead after a failure that passes with time). "Scan now" runs
  the scan inside the request, for admins, at most once in five minutes per connection (the
  `RateLimiter`), and for a Cloudflare account waits up to a minute for Cloudflare's own scan first
  (see "Scan now and Cloudflare's own scan"). A connection is never scanned twice at once: a conditional `UPDATE` sets
  `scan_started_at` before the token is read, and only the scan that set it goes on; a scan that
  dies lets go by itself after ten minutes. There is no Queue because a self-hoster then gets no
  extra resource to create and pay for, and a scan is a few seconds and a handful of subrequests
  (one for Cloudflare; a few for GitHub plus OSV's batched lookups), which one Worker invocation
  carries. A Queue would be needed when scans stop fitting: more than 960 connections on one
  deployment (40 an hour at most, fewer when large), a repository whose scan outruns an invocation's CPU or subrequest limits,
  or scans that must not wait for the hour. Each scan would then be a message, with retries and
  backoff for the failures that pass with time, and the claim in D1 would stay as it is.
- **The first scan runs when the token is connected,** in that request, so the page has something
  to show; if it fails, the connection stays and says what failed.
- **An admin can replace a token** (`replace-token`): the new one is checked the same way, for the
  same repository, then sealed and scanned. It is how a connection that needs attention is mended
  without losing what has been dismissed.

### Scan now and Cloudflare's own scan

Cloudflare refreshes an account's Security Insights on its own schedule (every 7 days on Free), so
reading them right after a fix would still show the problem. For a Cloudflare account, "Scan now"
(the page's button and the MCP tool `start_scan`) therefore asks Cloudflare to scan first, waits for
it, and only then reads (`cloudflareScanFirst` in `server/connections/cloudflare-scan.ts`, on
`packages/scan/src/insight-scans.ts`). The daily scans and the scan after connecting never do:
they read the insights as Cloudflare last left them, and spend nothing.

- **The account-level scan, every issue type:** `POST /accounts/{id}/security-center/insights/scans`
  with `{}`. It changes no setting, rule or record; it uses one of the account's **5 on-demand
  scans in a rolling 24 hours**, which Cloudflare counts for account and zone scans together and
  enforces itself.
- **First it lists the account's scans** (`GET` on the same path, which also gives the quota). A
  scan still running, one Guard started a few minutes ago or one started in the dashboard, is waited
  on instead of starting another. When the list says none are left, or the list itself is rate
  limited, nothing is started.
- **It has one minute, all of it**: the list, the start and the wait, each response's body
  included, end together under one deadline (an abort signal), so a request that stalls cannot hold
  the connection's claim. It looks every 5 seconds with the same `GET`. A scan that has not finished
  by then is said to be running: the page asks to press "Scan now" again in a few minutes, which
  waits on that scan rather than starting another. A failed look ends the wait. It is `running`
  only while the last list read shows that very scan in progress. A list that answers without it
  (Cloudflare's list may lag), a look that failed before one showed it, or a minute that ran out
  mid-request makes it `unconfirmed`, never `running`, and after a start of Guard's own no count
  is shown with it.
- **The quota shown is a fresh one or none.** After a start, or a start that failed, only a list
  read after it is shown. After a `429`, only a read that agrees none are left. Otherwise the quota
  is null and the page says nothing of it, rather than a count from before.
- **Every refusal is an outcome, never a retry.** `403` on the start is `needs_permission`, `429`
  is `quota_spent` (followed by one `GET` to say when the next may start, never another `POST`),
  anything else is `failed`. Guard's own read goes on in every case, and the page and `start_scan`
  say which it was (`cloudflareScan`: `completed`, `running`, `needs_permission`, `quota_spent`,
  `failed` or `unconfirmed`), with the scans left or the time the next may start when known.
- **A read token may not start it.** Observed on Gateweave Cloud's production account on
  2026-12-18: the account-level `POST` with the read-only token Guard asks for was refused with
  `403`, which the API specification does not document for that path. Cloudflare's documentation
  ([Roles and permissions](https://developers.cloudflare.com/security/security-insights/roles-and-permissions/))
  gives the start to **Account › Security Center Insights › Edit** (the zone-level start, `POST
  /zones/{id}/security-center/insights/scans`, to Zone › Security Center Insights › Edit). Neither
  was tried: Guard asks for neither and never widens a token by itself. With a read token, "Scan
  now" says "Scan now unavailable: needs Account › Security Center Insights › Edit", spends nothing
  and reads the insights as they were.
- **How to allow it,** for an owner who wants fresh scans: edit the token in Cloudflare's dashboard
  and change Account › Security Center Insights from Read to Edit, then replace the token here. That
  permission also lets the token archive findings and turn Cloudflare's automatic scans on or off.
  Guard does neither: it still only starts scans and reads.
  Which permission the account-level start takes is to be checked live with a real read-only token
  and written here.

### Traffic

Guard counts what a Cloudflare account's WAF and bot features did to each zone's requests, per UTC
day, and raises a finding when a zone's day is far above its usual. It needs the zone permission
Analytics › Read, on all zones. The code is `packages/scan/src/traffic.ts` (what is asked of
Cloudflare), `apps/web/src/server/connections/traffic.ts` (what a scan reads, judges and writes) and
`traffic-gateway.ts` with the Traffic page (what members see).

- **What is read.** After Insights, a scan lists the account's zones (REST `GET /zones`, paged;
  only `active` ones are kept). For the full UTC days not stored yet, from yesterday back to 8 days
  ago (so a first scan already has the week the spike rule needs), it reads
  `httpRequestsAdaptiveGroups` with `securityAction_neq: "unknown"`, grouped by `date`: counts by
  action and security feature, and the top 10 countries and hosts among the mitigated requests.
  Today is incomplete and is never read or stored. For yesterday only, and only for the 20 zones with
  the most acted-on requests, it reads the rules that acted, from sampled events
  (`firewallEventsAdaptive`): at most two pages of `min(10000, maxPageSize)`, each event weighted
  by its `sampleInterval`, the top 10 by count, marked `partial` when the cap cut the day short.
  A zone's `last_day` is the last complete day of WAF counts read. A scan skips those counts
  when it already has them.
- **What is stored, and what never is.** D1 holds counts and nothing that names a visitor:
  `traffic_count` (connection, zone, UTC day, dimension `action`, `country`, `host` or `rule`, key,
  count, and for a rule its description, source and whether it is partial) and `traffic_zone` (the
  zones a connection last saw: id, name, plan, the first and last day of the contiguous run of days read, last failure). Both cascade from the
  workspace and from the connection, so removing a connection removes its traffic, and a zone that
  leaves the account takes its counts with it. A scan deletes the connection's days older than 90, and the
  daily run deletes every such day, so they go even when a connection can no longer be read.
  Guard asks only for `ruleId description source action sampleInterval datetime` of an event, and
  never for an address, a user agent, a path, a query, a ray id or an ASN;
  `packages/scan/test/traffic.test.ts` and `apps/web/test/traffic.test.ts` fail if a query names one,
  or a column could hold one. Host names are the customer's own zones'. No traffic is ever logged.
- **What was measured** on 2026-11-14, on an account of 30 Free zones, since the docs state little:
  `firewallEventsAdaptiveGroups` is off on the Free plan (`settings` says `enabled: false` and a
  query fails), so it is never asked for; `httpRequestsAdaptiveGroups` works on Free (30 days a
  query, up to 10,000 groups a page, a `count` already scaled for sampling, no rule id) and its
  `botScoreBucketBy10` is refused; `firewallEventsAdaptive` works on Free and has `ruleId`. A query
  may name 10 zones at most, so zones are asked ten at a time, nested in the account
  (`viewer.accounts(filter: {accountTag}).zones(filter: {zoneTag_in})`), with
  `X-Rate-Limit-Type: account-based` so each zone has its own budget. At most four calls are in
  flight. Errors come back as HTTP 200 with an `errors` array: a missing permission is
  `zones [<tag>] are not authorized` or `Actor … does not have permission`, and a spent budget has
  `extensions.code` `budget`. They become `forbidden` and `rate_limited`; only the kind is kept,
  never the message, which may carry a token's id.
- **It never fails the Insights.** The token's traffic failure is kept on the connection
  (`connection.traffic_outcome`: `ok` or a failure kind) and, for a zone that failed alone, on the
  zone (`traffic_zone.last_failure`), and the Connections and Traffic pages say what to fix. The
  traffic is written in a batch of its own before the findings are changed, so a failing write cannot
  keep the insights from being recorded. A failure that passes with time brings the next scan within
  the hour.
- **The spike rule.** `waf_spike`, source `cloudflare`, one finding per zone, severity `low`
  (the WAF is working; it is worth a look, not an alarm). Yesterday's mitigated requests are more
  than 5 times the median of the 7 days before, with at least 3 of those days known and at least
  500 mitigated requests yesterday. A known day is one Guard has read: in the run from `first_day` to
  `last_day`, a day with no rows had nothing acted on and counts as 0, while a gap (a long pause or a
  failing token) starts a new run so unread days are never zeros. Mitigated means the actions `block`, `challenge`, `jschallenge`,
  `managedChallenge` and `connectionClose` (the API lists its `securityAction` values nowhere, so
  anything else, such as `log` or `skip`, counts as the request getting through). The fingerprint is
  `traffic:<account>:waf_spike:<zone id>`, so it is one finding while it lasts and resolves on the
  first scan where yesterday is no longer a spike. Like an unreadable lockfile, a zone Guard could not
  read keeps its spike finding open (`held` in `scan.ts`).
- **Server errors.** Each scan checks yesterday's visitor requests per zone. Guard raises
  `edge_5xx` when at least 100 requests and at least 1% of the total ended in a 5xx response.
  Severity is `moderate` below 5% and `high` from 5% up. Both the total and the counts by
  `edgeResponseStatus` use `requestSource: "eyeball"` because Cloudflare can record Workers Cache
  API and Early Hints cache misses as 504s that no visitor saw. The counts appear only in the
  finding title. A failed read holds only the affected zones' server error findings, independently
  of the WAF read.
  A 530 on a host name with no DNS record is left out of both counts: it is Cloudflare's answer when
  no server stands behind a name, and scans for open development servers invent names such as
  `app.<zone>`, so no visitor of the site met it (SEC-123). The errors are counted by host as well,
  and only when a zone would get a finding are the busiest five hosts with 530s looked up
  (`hostsWithoutRecords`: the name itself, then a wildcard at each level up to the zone), with
  Zone › DNS › Read, the optional permission DNSSEC reads with. Without it the
  same hosts are looked up in public DNS over HTTPS (`hostsWithoutAddress`, Cloudflare's resolver,
  no token sent): a name with neither an A nor an AAAA answer has no record. When that fails too,
  every error counts. Only whether a record exists is read, never its content.
- **The Traffic page** (`/$workspace/traffic`, `GET /api/traffic/<workspace>`) is for any member and
  answers a non-member as a missing workspace. Per zone it draws the stored days as inline SVG bars
  with a text summary beside it, and lists yesterday's top rules (marked "sampled", or "partial"), the
  top countries and hosts of the last seven days, and this week against last week. A zone with nothing
  stored says why: not scanned yet, no permission, or nothing acted on.

### Asking the site

For `always_https_not_enabled`, `tls_not_enabled` and `hsts_not_enabled`, Cloudflare speaks of the
zone's setting, and a site whose own code or host does the job would look unsafe. So a scan asks the
site itself (`connections/settings-check.ts`): a public DNS lookup, then at most one `HEAD` over
http and one over https, following no redirect, with no cookie and a five second timeout. Only host
names inside an active zone of the account are asked, five at a time and at most 100 a scan, those
asked longest ago first. A scan of 100 names with an address makes 300 requests (100 lookups and
200 to the sites), 400 where they have only IPv6.

- **The site does it** (a redirect to https on the same name; a valid certificate; a `max-age`
  above zero): the finding is resolved, not dismissed, with a note, and opens again when a later
  check sees otherwise. After that it takes two checks in a row to close it, so a site that comes
  and goes does not open and close its issue in Track on every scan.
- **The name does not answer** (no address, or no connection on either): open at low severity.
- **A timeout, a server error or a refusal** changes nothing. An uncertain check closes nothing.
- **The name is in no zone of the account** (GRD-49): Cloudflare's insights can go on naming a zone
  that left the account long ago. When the scan listed the account's zones whole, and the name
  belongs to none of them in any status, the finding is shown at low severity with the note "This
  name is not in a zone of this account any more." It is not closed, and it comes back to its own
  severity once the zone is in the account again. A listing that failed, or named no zone at all (a
  token may list none), changes nothing; a
  dismissed finding, or one the site check closed, stays as it is. Only these three kinds get the
  note: other insights about such names are not judged in this step.

### Changes

A scan of a Cloudflare connection reads the account's audit log (`GET /accounts/{id}/logs/audit`)
with Account › Audit Logs › Read, which is optional: without it the connections page says the log
was not read, never that nothing changed. It asks for successful changes only, oldest first, from
the newest entry it has read, and an hour before it for entries logged late; a first read goes 30
days back. A scan reads at most five pages of 100; with more, the page says it is behind and the
next run comes within the hour.

The person is not stored, not even as a hash. `packages/scan/src/audit-log.ts` names the fields that
are read: an entry's id, the action and its time, the product, type and id of what changed, the zone
id, and the actor's type, context and token id. The request and response bodies are turned into
three yes-or-no facts in memory and dropped. The page links to Cloudflare's own log for who.

`account_change` keeps one row for each change worth a look: an API token created or changed, a
member added or changed, a rule or ruleset deleted or switched off, a DNS record whose proxy was set
off, a weak SSL mode or minimum TLS version set, an Access application or policy deleted. The log
gives no earlier value, so "switched off" and "weakened" say what was set, not what it was before.
`account_change_count` counts every change by product and day; an entry logged late is listed but
not counted. Both are kept 90 days and deleted by the daily run.

### The account's API tokens

Two findings Security Insights does not make (checked against the class list Guard knows,
`server/connections/titles.ts`; Cloudflare's API specification names no class list), read on every scan
of a Cloudflare connection with `GET /accounts/{id}/tokens` (`packages/scan/src/account-tokens.ts`,
`server/connections/account-tokens.ts`):

- **`api_token_no_expiry`** (moderate): an active account token with no `expires_on`.
- **`api_token_unused`** (low): an active account token last used more than 90 days ago, or never
  used and made more than 30 days ago, so a new token is not reported on its first day. A token
  whose creation time Cloudflare does not give is not called unused.

They need **Account › Account API Tokens › Read**, which is optional. Without it, or when the list
fails or a page of it does, this part of the scan judges nothing: its findings are neither made nor
closed (held, as Traffic's are), and the rest of the scan goes on. How the last read went is kept in
`connection.tokens_outcome`, and the connections page says when the permission is missing and the
check is off. Only account-owned tokens are listed; a user's own tokens need a user token, which
Guard does not ask for.

The list is read to the end its `result_info.total_count` names, page by page, and a page shorter
than asked for is not taken for the last one. A list without that count, whose pages do not add up
to it or whose count changes between pages, a status Guard does not know, or a malformed date fails
the read, and is held like any other failure: a date read as missing would say a token never
expires or was never used.

**What is kept of a token is its id, status and dates.** Its name (a person's words, which can say
what it is for), `policies`, `condition` (IP lists), `creator_email_at_creation` and
`token_prefix`/`token_suffix` (part of its value) are left out of the schema, so they are stripped
at the boundary and never reach the Worker; tests fail if one is stored. A finding names the token
by its id, so neither the page nor an email carries anything a person wrote there.

### DNSSEC of the account's zones

Four findings of Guard's own, read on every scan of a Cloudflare connection with
`GET /zones/{id}/dnssec` for each zone Traffic listed (`packages/scan/src/dnssec.ts`,
`server/connections/dnssec.ts`). Security Insights has no class for a zone's DNSSEC state. The
states are Cloudflare's ([DNSSEC states](https://developers.cloudflare.com/dns/dnssec/dnssec-states/)):

- **`dnssec_off`** (low): `disabled`, with or without a `modified_on`; no date means the zone never
  had DNSSEC, or had it deleted.
- **`dnssec_pending`** (low): `pending`, DNSSEC turned on with no DS record at the registrar yet,
  only once it has stood more than 7 days by a known `modified_on`. A pending zone whose date
  Cloudflare does not give cannot be aged, so it is held: no finding opens for it, and one already
  open is not closed. `pending-disabled` without a date is held the same way.
- **`dnssec_ds_left`** (moderate): `pending-disabled` for more than 7 days, DNSSEC turned off with
  the DS record still at the registrar, which can make the zone fail to resolve for validating
  resolvers.
- **`dnssec_error`** (moderate): `error`, at once.

Each is fingerprinted `dnssec:<account>:<zone id>`, so a zone keeps one finding as its state moves.
It needs **Zone › DNS › Read** on all zones, which is optional. A zone that cannot be read judges
nothing: its finding is neither made nor closed, and the others are read. When Traffic cannot list
the zones, all of them are held. A status Guard does not know, or a malformed date, fails that
zone's read the same way. Zones are read six at a time, within 20 seconds of a scan
(`DNSSEC_CONCURRENCY`, `DNSSEC_BUDGET_MS`); at the deadline, requests still running are called off,
and every zone not read by then is held for the next scan, so a slow Cloudflare never keeps a scan
past its lease. Each day the scan starts at a different zone so it can cover large accounts over
several days. The zone list itself is read to the end its `result_info.total_count` names, and
fails, holding everything, when the count is missing, its `total_pages` disagrees with it, a page
comes up short or past `total_pages` before the count is reached, a page is sent twice or is not
the one asked for, or a zone's status is not one Cloudflare names (`active `
with a space included): a zone left out would have its findings closed and its stored traffic
deleted. How the last read went is kept in `connection.dnssec_outcome`: `ok`,
`partial` when some zones could be read and others not (a token scoped to some zones), or the failure
when none could, a refusal shown before a failure that passes with time. The connections page says
the check is off only in that last case. Only the state and its
date are kept: the zone's keys and digests are public, but nothing here needs them.

### Protection

Guard shows what each Cloudflare zone has: which protections are on, the zone's custom WAF rules,
and what those rules have done. It is for people who do not live in the dashboard, so the page
speaks in plain sentences, shows at a glance what is wrong, and links each fix to the zone's page in
Cloudflare. It needs three read permissions on all zones, all optional: Zone › WAF › Read, Zone ›
Bot Management › Read and Zone › Zone Settings › Read. Connecting still needs only the first three
(Insights and Analytics). The code is `packages/scan/src/protection.ts` (what is asked of
Cloudflare), `apps/web/src/server/connections/protection.ts` (what a scan reads, judges and writes),
`protection-gateway.ts` with the Protection page (what members see), and
`apps/web/src/lib/protection.ts` (the statuses, sentences and overview counts, which are plain
functions with unit tests).

- **What is read.** After Traffic, a scan reads each of the zones Traffic listed (the active ones),
  one zone at a time, with five requests made together: the entrypoint rulesets of the phases
  `http_request_firewall_custom`, `http_request_firewall_managed` and `http_ratelimit`
  (`GET /zones/{zone}/rulesets/phases/<phase>/entrypoint`, which answers 404 when the zone has
  nothing there), `GET /zones/{zone}/bot_management` (`fight_mode`) and
  `GET /zones/{zone}/settings/security_level`. When a managed ruleset is deployed, a sixth request,
  `GET /zones/{zone}/rulesets`, gives its name. DDoS is not read (it needs another permission and is
  always on), and `http_request_sbfm` is not a phase on these zones.
- **What was measured** on 2026-11-14, on an account of 30 Free zones: the custom entrypoint
  answers 200 with `rules[]` (`id`, `ref`, `version`, `action`, `description`, `enabled`,
  `expression`, `last_updated`) or 404 when there are none; the managed one is 404 on all 30; the
  rate limiting one is 404 when there are no rules; bot management and the security level answer
  200 with the permission and 403 without it. Cloudflare's docs (developers.cloudflare.com/waf/tools/security-level/,
  updated 2026-04-16) say the security level now only turns Under Attack mode on or off: the threat
  score is always 0, so `essentially_off`, `low`, `medium` and `high` no longer change who is challenged.
- **The managed entrypoint describes explicit zone-level deployments.** Cloudflare's WAF setup
  guide says the Cloudflare Free Managed Ruleset is deployed by default on Free plans, so a zone
  with a recognized Free plan and no explicit deployment reads "Inferred on". A recognized paid
  zone with no zone-level deployment remains actionable. It may have an account-level deployment
  that Guard does not read. Missing or unfamiliar plan names stay unknown. An explicit deployment
  takes precedence, including one whose execute rule is switched off. A malformed managed rules
  response stays unreadable.
- **A rule's expression is never read or kept.** An expression can hold the customer's own secrets
  (a header value, an address in a skip rule). The field is left out of every schema in
  `packages/scan/src/protection.ts`, so zod strips it at the boundary, no column could hold it, and
  tests fail if one is stored, returned or shown. Of a custom rule Guard keeps its id, action,
  description (cut to 200 characters), whether it is on, and when it changed.
- **Each part stands alone.** Every part is `ok`, `none` (a 404 on an entrypoint) or `failed` with a
  failure kind, and one failing never spoils the others: a token with WAF but not Zone Settings
  still shows the rules. A failure never fails the scan or the Insights. The zone's row says which
  parts failed, the page says which permission is missing, and a failure that passes with time brings
  the next scan within the hour. Only a failure's kind is kept, never a message.
- **What is stored.** `protection_zone` (one row per connection and zone: each part's state, its
  values or failure kind, and when it was read) and `protection_rule` (the zone's custom rules,
  replaced on every scan, so a rule deleted in Cloudflare, or one that can no longer be read, does
  not linger). Both cascade from the workspace and the connection, and a zone that leaves the account
  takes its rows with it. They are written in a batch of their own before the findings change, as the
  traffic is.
- **Subrequests.** A zone costs five requests (six with a managed ruleset), on top of what Insights
  and Traffic cost. A Worker on Workers Paid may make 10,000 subrequests an invocation, so an account
  of a few hundred zones is within it; on the Free plan's 50 only a handful of zones fit. Requests
  are made five at once, one zone after another.
- **No finding from configuration.** Guard once raised `security_level_off` (low) for a security
  level of `essentially_off`. That warned about a setting that does nothing, since the security level
  now only means Under Attack mode, so the rule is gone. A kind a scan no longer makes resolves like
  any finding that is no longer seen, on the next scan, even where the level cannot be read: nothing
  holds it (`held` in `scan.ts` has no protection prefix). Insights already raises Bot Fight Mode
  and AI-bot findings (`manage_bot_fight_mode`, `no_challenge_ai_bots`) and Guard has seen no class
  for managed rules on a real account (`titles.ts` lists the classes seen), so it raises no finding
  for managed rules being off either: the Protection page shows it, and the overview counts it.
- **The Protection page** (`/$workspace/protection`, `GET /api/protection/<workspace>`) is for any
  member and answers a non-member as a missing workspace. At the top, one line per issue across all
  zones ("Bot Fight Mode off on 21 of 30 zones"); each is a filter on the zone list below. Per zone,
  a checklist of five lines (managed rules, custom rules, rate limiting, Bot Fight Mode, Under
  Attack mode), each with a status in words (Good, Worth a look, Not set up, Not readable, Not read yet),
  one sentence on why it matters, and where action is needed a "Fix in Cloudflare" link
  (`apps/web/src/lib/dashboard-links.ts`, the one module that knows the dashboard's paths). A part
  Guard cannot read says which permission to add and links to Connections. Under the checklist are
  the zone's custom rules: description, action, on or off, when it changed, and how much it acted.
- **A rule's activity comes from Traffic.** The page joins `protection_rule.rule_id` with the
  `traffic_count` rows of dimension `rule` (their key is the rule's id). Traffic keeps only the top
  10 rules of the 20 busiest zones for each day, from sampled events, so a rule with no row may still
  have acted. The page therefore says "No activity recorded" and never that a rule did nothing.
- **Token links.** Cloudflare's docs describe template URLs that pre-fill the token form
  (`https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=[…]&name=…`, with keys
  such as `analytics` and `zone_settings`), but list the keys of only a few permissions, and none
  for WAF, Bot Management or Security Center Insights. A link with guessed keys would tick the wrong
  boxes without saying so, so the connect form links to the token page and lists the permissions in
  words.

### Notifications

Findings reach people three ways, and the first needs nothing set up.

- **A "New" badge.** The Findings item in the sidebar counts the open findings that were raised
  since this member last opened Findings, and each such row says "New". `finding.raised_at` is when
  a finding became news: its first scan, or the scan that found it again after more than a day
  (`raisedAtFor` in `server/notifications/rules.ts`), so a finding that flaps within a day is not
  news twice. `notification_preference.findings_seen_at` is the member's side, per workspace; with
  none, they joined at `member.created_at` and see nothing from before. The page tells the server it
  has looked once it is on screen (`POST /api/findings/<workspace>` with `seen`, open to every
  member), never in the loader, which also runs when a link is only hovered. It sends the time its
  list was read, so a finding a scan raised after that stays new. The sidebar asks for its count
  (`GET /api/findings/<workspace>/new`) after every navigation.
- **An email when a scan finds new critical or high findings.** The hourly run sends these after the
  scans (`sendAlerts` in `server/notifications/send.ts`), so a finding from "Scan now" is told by the
  next hour at the latest. It looks for open, undismissed, critical or high findings whose
  `raised_at` is after their `notified_at`; a connection's first good scan sets `notified_at` as it
  writes them, since what was already there is no alert. A workspace gets at most one such email an
  hour (a row in `notification_log` is claimed first, in one statement, so two runs cannot both send)
  and findings raised in between wait for the next. A finding is settled when its email is claimed:
  one alert twice is worse than none. Only when Email Service refused it for every recipient is the
  claim given back, and the next hour sends one email with what waits. The weekly summary is the
  same. Findings raised more than 7 days ago and never told (email was off) are
  dropped from alerts. It goes to owners and admins by default and to members only when they turn it
  on.
- **A weekly summary.** The first hourly run on Monday from 08:00 UTC sends it, once per workspace
  per ISO week, so a missed 08:00 run is made up by the next hour's: `notification_log` is keyed by workspace, kind and week (`2026-W47`), and the row is claimed
  before anything is sent, so a retried or repeated run finds the week taken; a summary that could
  not be made gives its claim back. One run makes at most 20, since each costs about ten of the
  invocation's D1 queries, and the next hour's run goes on with the rest. It says what is open
  by severity, what was raised and resolved in the last seven days, the newest findings, and the
  last seven complete UTC days of WAF traffic as stopped (`block`, `connectionClose`) and challenged
  totals, left out when no zone has been read that far. A workspace with no connection is skipped.
  Default as for alerts.

Each member has two switches per workspace (`notification_preference.alert_email` and
`digest_email`, null meaning the role's default), in Settings, Notifications
(`/api/notifications/<workspace>`; a member changes only their own, which is the session's, never a
field of the request). Every email carries a link,
`/api/unsubscribe/<kind>.<workspace>.<member>.<mac>`, and `List-Unsubscribe` with
`List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) when the deployment's address is
https. The token is an HMAC of its purpose, kind, workspace and member under `BETTER_AUTH_SECRET`,
as Gateweave Track's inbox emails sign theirs. `GET` shows a page with a button, so that a link
scanner changes nothing; `POST` writes 0 to that one column for a current member and never anything
else, so a link can turn email off and nothing on. Every failure is the same 404 page, so nothing
says whether a workspace or member exists.

Email shows titles, severities, counts and the names people gave a connection or zone, never a
token or its hint, an address, a lockfile's path or anything read from a request. The links need
`BETTER_AUTH_URL`: the hourly run has no request to take the address from, so without it the email
has no button and no unsubscribe link, and says where to change the setting instead.

**Job heartbeats.** Each scheduled job writes when it ran and whether it worked to `job_run`
(`server/jobs.ts`). `GET /health/jobs` is public and answers with each job's name, the age of its
last run in minutes and `ok`, `late` (twice its interval and 15 minutes; for scans also when a due
connection has waited that long) or `failed`: 200 when all are ok, 503 otherwise.

**The webhook.** An owner or admin can give a workspace one address, on the Notifications page, for
Guard to call about new critical and high findings ([webhooks.md](webhooks.md) has what it sends).
It is off until then. The hourly run does it after the scans and the emails (`server/webhooks`), so
a scan never waits for a receiver. A call and the mark on its findings (`finding.hooked_at`) are one
batch, so a finding goes into one call; findings raised before the address was added are never sent,
and credential incidents are not sent at all. A call that does not arrive is tried again after 1, 2,
4 and 8 hours and a day after the first try, then given up; the page says so, and the workspace's
owners are emailed once until a call arrives again. The signing secret
is sealed like a connection's token (place `webhook:<workspace id>`) and resealed with the others.
The address must be public https, asked when it is saved and before each call; redirects are not
followed, and the receiver's answer is never read beyond its status.

### Credential incident reports

A deployment can designate one private GitHub repository for one workspace through the
`CREDENTIAL_IMPACT_SOURCE` Worker variable. Set it to JSON with `workspaceId`, the numeric
`repositoryId`, the `repository` owner/name, and a `componentLabels` object mapping report IDs
to the names people should see. An owner or admin then enables credential impact reports on that
GitHub connection. Use a fine-grained token scoped to the designated repository with Contents read.

The hourly run reads `security/credential-impact.json` from an immutable `main` commit after
checking the repository identity and privacy. The connection opt-in and saved token are checked
again before accepting a revision. Findings stay visible during a source error and use their
existing Track incident. The report treats an explicitly resolved revision as an update.

To consume the compiled v2 projection, add a `projectionV2` object to the same deployment
variable. Its keys are the source's opaque incident IDs. Each value has an `issue` with the
existing Track issue key and a `legacyRevision` with the last accepted v1 revision, or zero for
an incident with no legacy report. Each Track issue may be mapped only once. Record this baseline
when adopting the journal and keep it fixed as further source revisions arrive. Guard reads only
`security/credential-impact-v2.json` in this mode and rejects the whole snapshot if it contains
an unmapped ID. The first accepted revision pins the mapping to the workspace's actual legacy
revision. After adoption that issue accepts only newer observations from the same source ID
and baseline. One unchanged report at adoption advances the stored revision quietly. Changes
to the material impact still follow the existing notification policy. Disable the feed while
correcting source or mapping errors.

Credential impact shares the workspace's normal alert preferences and hourly slot, and sends to
verified addresses. Guard claims recipient and revision pairs before sending and checks each
recipient and the current binding again at handoff. Disabling closes the feed's queued notices. If several versions are waiting for one incident,
the email uses the latest material pending version. The recorded outcome refers to the request to
Email Service. An ambiguous outcome is retained for review and receives the same one-attempt
handling as a confirmed outcome.

### Actions: a finding in Gateweave Track, and a fix from Agents

Guard can report findings automatically to a Track source. An owner or admin saves one source key
per repository or Cloudflare account connection. All sources use the workspace's Track HTTPS origin.
Saving the first source switches the workspace to source mode and erases the sealed agent key, its
hint and the fix label in the same D1 batch. Existing MCP issues and proposals keep their links.
Manual filing and the Agents label action are available only in workspaces still using an agent key.

With **Connect Track**, Guard sends the connection name, its own origin, a return address, a random
state and a PKCE challenge to Track. A pending `track_connect` row keeps the state's SHA-256 hash,
the sealed verifier, the name and Track origin, the connection, workspace and user ids, and a
ten-minute expiry. Starting again replaces the connection's pending request.

The return page clears its query from browser history and submits a same-origin POST. Guard checks
the original user's session, their current admin or owner role, connection ownership and expiry.
Denial consumes the request. Approval changes a pending row to exchanging and gives it ten
minutes for recovery. Guard exchanges the code and verifier at the original Track origin, with a
ten-second timeout and redirects disabled. Guard checks the event endpoint, product, requested
name and key format. The team and workspace names are for display.
Workers invocation logs can record both `state` and `code` from the incoming return address
before the page clears browser history. The state only works for the signed-in starter in the original workspace.
The code is single use, expires after one minute and requires the verifier. The verifier stays in Guard until Guard sends it directly to Track during exchange.
Guard seals the undo token and records Track's UTC deadline (`undoUntil`). The save batch requires
an exchanging attempt, the starter's current owner or admin membership, and no newer setup for
the connection. It saves the source and marks the attempt saved together, clearing its verifier and undo token.
If D1 loses the acknowledgement, the attempt records its own outcome for a day.

A failed check or save claims the attempt as undoing. The daily run also claims expired exchanges
and retries undoing attempts. It drops all rows past their undo deadline and expires local attempts without undo tokens before handling up to 25
remaining jobs, never-tried first, then least recently tried, with the earliest deadline breaking ties.
Guard drops a job when its issued key digest is installed on any connection at the issuing Track origin or when Track answers
200 or `400 invalid_undo`. A paste racing the remote undo would require the issued key, which Track gives only to Guard during exchange and never shows to a person.
A transient failure keeps the sealed token, attempt count and HTTP status when available. If the
exchange supplied a usable token but omitted a valid deadline, Guard refuses setup and keeps
retrying until Track gives a terminal answer. Track
keeps a source that has received an event. Reconnecting leaves the previous source in Track.

Each source key is sealed under the workspace key with the connection id as additional data. The
daily secret rotation includes these keys. A digest prevents accidental reuse of a key between
connections. Only admins see its four-character hint. Guard stores its own origin at setup so an
hourly scan can link to Findings without an incoming request.

After setup, a recorded scan, a dismissal or a restore, Guard posts pending findings one at a time
to Track's `/api/events`. The fingerprint names the signal, except that a dependency finding that
moved lockfiles keeps the key of the finding it replaces. Its resolved predecessor then has no
clear to send while the replacement is unresolved: the signal never cleared. Dismissal takes
precedence over resolution. Guard maps moderate to medium, sends plain-text facts and a link to the finding,
and fits the serialized request within 16 KiB. Previously unseen findings start with an open
observation. MCP claims, proposals and filings are excluded. A connection lease serializes sends,
and the last minute's call times hold them to 50 a minute across scans: Track allows 60, counted
when they arrive, and a call takes time. Clears and dismissals go first, since they never add to
Track's limits and may free one, so an open that Track refuses cannot hold them back. Then come
findings whose last send did not fail, by severity, and last those whose send failed, so one event
Track keeps failing cannot hold back the rest. The hourly run sends unsent events and due retries
after scanning, even when no connection is due for a scan. It takes up to 20 connections with
pending findings and a free lease, starting with those Track has never answered, then those with
the oldest answers.

| Answer                                          | What Guard records and does                                                                                                                                                                                                                                 |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200                                             | Saves the sent state and severity, keeps the returned issue link (an answer with no issue leaves the link Guard has), and clears the 404 timer. A link on another origin than the configured one confirms the state but is not kept.                        |
| 400                                             | Logs the finding id, skips that state and severity until they change, and clears the 404 timer, since Track read the key.                                                                                                                                   |
| An event too large to send                      | Logs the finding id and skips that state and severity until they change, without calling Track.                                                                                                                                                             |
| 404                                             | Remembers the first 404 since the last success and waits an hour before asking again, since each unknown key counts against Track's limit for Guard's address. A 404 at least seven days after the first stops this connection until an admin pastes a key. |
| 429 or 503 with Retry-After                     | Waits until the Retry-After deadline, at most a day, and defers this connection. A new key ends the wait.                                                                                                                                                   |
| Network failure, invalid answer or server error | Leaves the attempt unconfirmed and retries the current observation at the next opportunity.                                                                                                                                                                 |

Settings shows the latest outcome in words and its time. Guard marks an attempt unconfirmed before
sending, so a lost response followed by a restore sends the open observation even if open was the
last state Guard saw acknowledged. A replacement key replays known signals and keeps the rate
window. "Stop reporting" removes every source key and the workspace's Track address, which lets it
connect again either way, to any address; issue links stay on the findings.

#### Manual filing over MCP

A finding is fixed where a team plans its work. An owner or admin connects the workspace to **one
Gateweave Track** in Settings, Gateweave Track (`/api/track/<workspace>`,
`apps/web/src/server/track/gateway.ts`): Track's address, the Track workspace's slug, the key of the
team issues go to, an **agent member's key** from that workspace, and optionally a label. Members
see whether it is set up, and the key's last four characters only owners and admins get.

- **Checked before it is kept.** Saving calls Track's MCP `get_workspace` with the key: the slug
  must be one the key can see (Track answers the same for a missing workspace and one it cannot
  see), the team must be in it, and the label, if one is named, must exist, since Guard never makes
  labels. A failure becomes one sentence (a revoked key, no such workspace or team, an address that
  is not Track, Track not reachable, or Track's own words). The key is sealed like a connection's
  token (`track_integration.key_sealed`, additional data `integration/<workspace>/track-key`), is
  opened only to call Track, and is sealed again by the daily run after `SECRETS_KEY` changes.
- **The address is where the key goes.** It must be https, with no name or password and no path;
  `http://localhost` is accepted only while Guard itself runs on localhost (`address.ts`). A kept
  key is reused only for the address it was made for: a new address needs a new key. No redirect is
  followed.
- **The client is Guard's own** (`mcp.ts`): `initialize`, `notifications/initialized` and
  `tools/call` over Streamable HTTP, with a bearer key, a 10 second timeout, a cap on what it
  reads, answers as an event stream or JSON, and results parsed with zod (loose objects, as
  Track's, so a field added there does not break Guard). `@modelcontextprotocol/client` was not
  taken: it is 7 MB unpacked, for stdio, OAuth and browsers a Worker never uses.
- **File in Track** (`filing.ts`) is for any member: it only makes an issue in the team's own
  Track. It calls `create_issue` with the finding's title and subject, a Markdown description,
  a priority from the severity (critical urgent, high high, moderate medium, low low, unknown none)
  and the label `security` only when the Track workspace has one. The description holds what Guard
  knows: severity, source and connection; for a dependency the package, installed and fixed
  versions, advisory id and link, lockfile and repository; for an insight its class and
  Cloudflare's fix link; for a WAF spike its sentence, which has the counts; and a link back to the
  finding. It is built from a short list of facts (`issue.ts`, `IssueFacts`) that has no field for
  a token, its hint, a secret or anything from the request, and text a scan or an advisory wrote is
  escaped so that it cannot make a link or a mention. Track sees the agent member only, not the
  member who pressed the button; Guard keeps who that was (`track_filed_by`).
- **One issue per finding.** The finding is claimed in D1 with one conditional update (`track_state`
  `filing`, taking a row that is unclaimed, or whose claim is older than two minutes, and is open)
  before Track is called, and let go if Track fails, by the same claimant's time, so a slow claim
  that was taken over cannot release the new one. When Track was asked to make the issue and did not
  confirm it, the finding keeps the time of that try (`track_filed_at` without a state), and the
  next click looks for the issue with `search_issues`, by the finding's link and title, before it
  makes one. The result is `filed`, with the issue's key and
  address (an address on another origin than Track's is replaced by the one Guard builds), or
  `proposed` when Track kept what was asked as a proposal because an admin set the agent to
  propose: the page says "Proposed in Track, waiting for a person" and files nothing again.
  Filing is limited to about 30 a minute per workspace, and checking an address and key to 20 an
  hour (`rate-limit/index.ts`). Removing the integration keeps the links findings already have.
- **Ask Agents for a fix** goes through Track. A Gateweave Agents trigger can be limited to Track
  issues carrying a label (see Agents' architecture, "Triggers"), and one conversation per issue
  opens the pull request. So the integration has one optional field, the label. When it is set,
  a dependency finding with a fixed version offers "Ask Agents for a fix", which files the issue
  with that label too, or, when it was already filed, adds the label with `update_issue` (once:
  Agents starts a run when the label is added). Guard holds no Agents secret and never talks to
  Agents; the pull request appears on the Track issue. With no label, nothing is offered, and
  Settings says how to set one up.
- **What Track is sent.** Titles, severities, versions, advisory ids, lockfile paths, repository
  and zone names, and Cloudflare insight subjects, which for multi-factor authentication are
  members' emails: all of it goes to the team's Track the workspace chose, which Settings says. No
  token, token hint, key or request detail goes.
- **Reaching Track from Guard.** Guard and Track are Workers on the same zone in Gateweave Cloud.
  `global_fetch_strictly_public` in `wrangler.jsonc` makes a request to a host on Guard's own zone
  go in through Cloudflare, to the Worker that serves it, as Track and Mail do. What Guard fetched
  before (Cloudflare's API, GitHub, OSV, a sign-in provider) is on public hosts and is unchanged.

### MCP: an assistant that acts as the person who approved it

A team asks its AI assistant what is wrong in its Cloudflare account, and the assistant reads Guard.
`/mcp` is a Model Context Protocol server over Streamable HTTP (`apps/web/src/server/mcp/`), built as
Gateweave Track's is: a person pastes `https://<guard>/mcp` into Claude Code, Claude.ai or any MCP
client and signs in in the browser. There is no key to copy.

- **OAuth only.** Better Auth's MCP plugin (`mcp`, with `jwt`) makes Guard an authorization server
  for the one resource `<origin>/mcp`. It is on only when `BETTER_AUTH_URL` pins Guard's address,
  since tokens are bound to that URL; without it `/mcp` and the discovery documents answer 404.
  Clients register themselves (dynamic and unauthenticated registration, five a minute per client
  address), sign in at `/login` and meet the consent page `/oauth/consent`, which names the app
  and where the grant goes, since anyone can register a client under any name. Consent is never
  skipped. Scopes are `openid profile email offline_access guard`. The documents are served at
  `/.well-known/oauth-protected-resource` (and `.../mcp`),
  `/.well-known/oauth-authorization-server/api/auth` and
  `/api/auth/.well-known/openid-configuration`. The plugins add the `jwks` and `oauth_*` tables
  (`0009_mcp_oauth.sql`); the routes that would let anyone manage clients or grants are closed in
  `disabledPaths`, and `routes.test.ts` lists every route that is open.
- **The endpoint verifies the token itself** (`protect.ts`): signature against the keys read
  in-process rather than over the network (a Worker's request to its own hostname fails in
  production), issuer, audience (the resource), expiry, `azp`, the `guard` scope, and DPoP binding
  where a token has one. A failure is a 401 with `WWW-Authenticate` and the protected-resource
  metadata, as MCP clients expect.
- **A person sees what they allowed, and takes it back** (Settings, AI assistant, `grants.ts` and
  `grants-gateway.ts`). Grants belong to the person, not to a workspace, so the list is the same in
  all of theirs and every role sees it. One row per app with a consent: the name it gave itself
  (marked as such, since any app can call itself anything), where it goes (the consent page's
  words, `redirectDestination`), when it was allowed, and when it last refreshed its access, which
  is the newest `rotated_at` among its refresh tokens (a refresh rotates the old token), so it is
  at most an hour behind and empty for an app that never came back. No token or token id is read.
  "Take back" (`POST /api/assistants`, Origin checked, the person from the session) deletes that
  person's refresh tokens, access tokens and consent for the app in one D1 batch. Someone else's
  grant to the same app stays, and an app the person never allowed answers the same "not found" as
  one that does not exist. Better Auth's own routes for this stay closed.
- **Some ends of a session end every grant:** a password reset, a password change, and a logout
  from the sign-in provider that names no single session (`endAllGrants`). Signing out of one
  browser, and a provider logout that names one session, leave assistants connected.
- **A grant is checked on every call.** An access token is a signed JWT that is good for an hour
  whatever happens in D1, so after verifying it `/mcp` reads `oauth_consent` for the token's
  person and app and requires the `guard` scope. That read runs together with the rate limit, not
  after it, and uses `oauthConsent_userId_idx` (a person has a handful of consents, so no index on
  `(user_id, client_id)` was added). A missing grant is answered as an invalid token, so the client
  asks the person again. The refresh token is gone too, so a refresh is refused as well.
- **Apps nobody allowed are pruned.** Anyone can register a client, so the daily run deletes those
  registered without a user, more than a day old, with no consent and no unexpired refresh token.
  Their `oauth_client_resource` rows go with them. A client someone allows is never touched.
- **Session cookies are never accepted at `/mcp`.** A page cannot make a signed-in browser call it,
  and the endpoint reads only the `Authorization` header.
- **A token acts as the person who approved it,** in every workspace they belong to. Every tool
  but `list_workspaces` takes the workspace's slug, and `findMembership` checks D1 on each call: a
  non-member gets the same "not found" as for a missing workspace, in the same words. What a role may
  do is not decided in the tools. Each tool calls the function the page's endpoint calls after
  "who is this member": `findingsOf`, `findingOf` and `changeFindingsAs` (`findings-gateway.ts`),
  `scanNow` (`gateway.ts`), `protectionOf` (`protection-gateway.ts`) and `trafficOf`
  (`traffic-gateway.ts`). `list_connections` reads the
  same connection rows through `connectionRefs`, without token fields. So a member's token can read
  and nothing else, an owner's or admin's can also dismiss a finding, with a reason held to the
  page's bounds, and start a scan under the page's limit of once in a few minutes per connection.
- **Tools.** `list_workspaces`; `list_connections` (name, kind, target and scan and traffic
  health, never a token or hint); `list_findings` (the page's filters, plus kind, connection and
  "new since I last looked", in the page's order, 50 by default and at most 200 a call, with a cursor
  that is only an offset); `get_finding` (all the page shows, for a package its installed and fixed
  versions, lockfile and repository, and who dismissed it and why); `dismiss_finding`;
  `start_scan`, which waits for the scan and returns its outcome; `traffic_summary` (the page's
  periods: 14 days, this week against the last, yesterday's rules, the week's countries and hosts, and
  what Cloudflare did by action; never addresses, user agents or paths, which Guard does not store);
  and `protection_summary` (each zone's protection as the last scan stored it, with when it was read
  and what differs from the advice; what Guard does not know is `unknown`, never off, and nothing is
  read from Cloudflare for it).
  Reading through MCP does not clear the person's "New" badge.
- **What is never returned:** a token, its hint, a sealed value, a rule's expression (Guard never
  reads one), the Track key, or anything of another workspace. A finding about multi-factor
  authentication names the account's members by email, as the page does for every member, so the
  person's assistant receives what the person can see, and no more: connect only assistants you
  trust. Titles, subjects and rule descriptions come from Cloudflare accounts and public advisories,
  and the tool descriptions tell the model to read them as data.
- **Outputs are loose objects,** because a client keeps a tool's output schema from when it
  connected and a strict one would fail every call after a field was added. Errors come in English
  with a stable code: `not_found`, `forbidden`, `invalid`, `rate_limited` or `upstream` (anything
  unexpected, in words that say nothing about what failed).
- **Rate limit.** Calls are counted in the `RateLimiter` Durable Object per person and OAuth client
  (not per token, which changes on every refresh): 60 at once, refilling over a minute, within 600
  an hour (`allowMcpCall`). Over it, the answer is 429 with `Retry-After`.
- **The consent page** is a page like the others: the same security headers and policy, nothing
  cached, light and dark. `oauth` is a reserved workspace slug.

### When a query of D1 fails

Everything in the Worker that asks D1 asks through `createDb` (`apps/web/src/server/db/index.ts`),
which `server/auth` calls once: Better Auth and its plugins, the pages' server functions and
endpoints, `/mcp`, the unsubscribe link and the two scheduled runs. Much of it asks the binding
itself rather than Drizzle, through `db.$client`: the scans, traffic, protection, notifications
and what assistants were allowed. `createDb` wraps the binding before it gives it to Drizzle, so
`db.$client` is the wrapped one and both of the following hold for it too. Nothing else may reach
`env.DB`. The rate limits' Durable Objects are not part of this: their storage is inside the
object, with no network between a query and its answer.

- **A read that fails for a moment is sent again**, up to three times in all
  (`apps/web/src/server/db/retry-reads.ts`), before a page or a session check is told. D1 can fail
  so, and so can the local runtime under load, where one failed read of a session makes a
  signed-in person's page a 500. Only a single `select` is sent again, on the database or on a
  session of it (`withSession`): a write may have happened although its answer was lost, and a
  batch, or a text with a second statement after a `;`, may hold writes. A statement that writes
  and answers with rows is a write too, so the `update … returning` that takes a connection for a
  scan, the one that takes a finding to file it in Track and the one that marks findings as told
  by email each run once, as do the inserts that take a workspace's turn for an alert or a digest:
  a read sent again never makes a scan, an issue or an email happen twice. And only for a failure
  Cloudflare's D1 error list says to retry (a lost connection, the database's object reset or
  updated, a replica cut off, a node that could not be reached), or the local runtime's own.
  Everything else is the caller's at once: an overloaded database is not helped by more requests,
  and a failure nobody recognises is not known to be safe to repeat. The waits are about 25 and
  100 ms, each times a random factor between 0.5 and 1.5, so reads that failed together do not
  come back together. Each resend is logged by a fixed name for the failure and the attempt's
  number, never with D1's words, which can carry what a row held. A read that works is sent once
  and waits for nothing.
- **A query that failed says nothing of its statement.** Drizzle's own error is `Failed query:
  select … params: …`, with every value the statement was given, and whoever catches an error
  tends to log it or show it. Better Auth logged a session read that failed, the token among its
  values, and a refresh token's lookup with the stored token. A page whose read failed showed the
  statement and its values. An endpoint that catches nothing left it to the runtime, which logs an
  uncaught error by its message: a token that could not be replaced was logged sealed, beside its
  last four characters, against invariant 2. So `createDb` throws a `DatabaseError` instead
  (`apps/web/src/server/db/query-failure.ts`), whose message is `A database query failed
  (reference 1a2b3c4d)` and nothing else. For Drizzle it is made where its session prepares a
  query, the one place every builder, `db.query`, `db.get`, `db.all`, `db.run` and a transaction
  go through.
- **What is asked of the binding itself fails the same way** (`failingPlainly` in the same file).
  D1's own error has no statement and no values, but it is D1's words, which nothing promises hold
  nothing of a row, and `/mcp` answered an assistant with them when it could not read what the
  person allowed. Each of `first`, `all`, `raw` and `run`, a batch, and a session's statements
  throw the `DatabaseError`; a query through Drizzle passes both layers and is logged once.
- **The log has what the error leaves out**, once per failure: `d1: a query failed (<kind>),
  reference <reference>: <statement>`. The statement is the text with its `?`, cut at 600
  characters, never the values, and a batch names no statement. The app writes no value into a
  statement's text (a `sql` template binds what it is given, and `sql.raw` and the hand-written
  statements interpolate only the code's own constants, such as a column's name), which has to
  stay so. The kind is D1's code at the start of its words, SQLite's at their end, a name for each
  thing D1 says in fixed words (the passing ones of `retry-reads.ts`, and `overloaded`,
  `queued-too-long`, `queue-full`, `cpu-reset`, `memory-reset`, `storage-timeout`,
  `response-too-large`, `too-many-api-requests`, `too-many-variables`, `syntax-error`), a
  constraint or a missing table or column by the schema's names, and what a trigger of the
  migrations refused with (`a workspace must keep an owner`, `sign-up is closed here`, `a server
  must keep its owner`, `the sign-up list is full`, `a workspace may have at most 50
  connections`). Those are quoted only right after D1's code: never D1's words as they came, since
  the same words further in may be what a row held. A trigger with new words is added to that
  list, which a test checks against the migrations.
- **Nothing reads a database error's message to decide what to answer.** An address that has an
  account, a workspace address that is taken and an only owner are asked about before the write,
  or asked about again after it failed, as deleting an account does when the trigger refuses its
  batch. Adding to the sign-up list once looked for the trigger's words in the error's message. It
  asks the failure's kind now (`refusedBy`), which names a trigger's refusal only where D1 put
  SQLite's words right after its code, so the list is called full exactly when the trigger
  refused. Counting the list again would not do: an insert that was written while its answer was
  lost can leave the list full with the entry on it. Connecting an account asks the kind too: it
  says the account is connected already only when the unique index on the target (or on a
  repository's id) refused (`refusedByUnique`, which names the index's columns), and that the
  workspace is full only when the trigger did. Any other failure of that insert is thrown as it
  came. It once answered "already connected, or this workspace is full" for whatever the insert
  threw, an outage included.
  The error's cause is an error that says the kind only, which Better Auth's oauth-provider reads
  to tell a database not migrated yet (`no such table`) from a real failure when it seeds
  `oauth_resource`.
- **A scan that cannot write records nothing, says so on its connection and backs off.**
  Everything a scan writes is one batch, sent once, so a failure leaves the findings as they were.
  The scan logs `scan: could not record DatabaseError` beside the `d1:` line. Then one small
  statement of its own clears `scan_started_at`, sets `last_scan_outcome` to `unrecorded`, which
  the Connections page puts into words, and moves `next_scan_at`: an hour ahead the first time,
  since most failures of D1 pass, and a day ahead when the scan before it was `unrecorded` too.
  Left due, such a connection was read every hour for nothing and came first in every hourly run,
  so ten of them took a run's ten places from the rest. No row of `scan` is written for it. If
  that statement fails as well, the connection is as a scan that died leaves it: taken until the
  lease runs out, and due. `runScan` tells such a scan (`unrecorded`) from a connection nothing
  was read from (`held`), so "Scan now" and an assistant's `start_scan` say that the scan ran and
  could not be saved, where they once said that a scan was already running; the allowance of
  "Scan now" stays spent, since the account or repository was read. Connecting and replacing a
  token answer with `scanState` beside `scan`, for the same reason. What it found is the batch's
  values and is in neither line. A failed read of the stored traffic or protection only
  leaves that part unjudged, as an upstream's failure does. The hourly run's own first read, and
  the daily run's deletes, fail the run, which the runtime records by the error's message.
- **A page shows no error's message.** `RouteError` says that the page could not be loaded, and
  the reference if the failure has one, which it looks for in the error's causes too. The
  workspace's pages ask server functions for what they show, and of a server function's error
  only the message crosses to the browser. One whose reference is in a cause, as Better Auth's
  `Failed to get session` is, leaves with the reference added to its message
  (`apps/web/src/start.ts`). That file also lists the framework's guard on server functions
  (`createCsrfMiddleware`, for `handlerType === "serverFn"`) as its request middleware, because a
  start instance replaces the framework's default request middleware, which is that guard: left
  out, a server function would answer a request from another site, with the person's cookie, as
  it answers the app. A dialog or a toast still shows the message of what a server function
  or Better Auth answered, which for a failed query is that sentence or nothing. The endpoints
  under `/api/` answer 500 without a word of the error, and an assistant's tool is told `Guard
  could not do that just now`, as it was before.

None of what `query-failure.ts` reaches for in Drizzle is in its public types. With a session it
does not know, `createDb` throws as the Worker starts, and with a prepared query sent some other
way, at the first query: either is better than the statements being in the errors again. A
deployment without a database (a branch's Preview) is left as Drizzle made it, so it starts and
answers its 503. The schema generator's configuration (`auth/cli.ts`) asks nothing, and makes its
database without `createDb`, which refuses a stand-in that is no binding.

### Words and numbers

Every user-facing string of a screen sits in one object (`TEXT`) near the top of its module, and
dates and numbers go through `Intl` (`apps/web/src/lib/dates.ts`, `numbers.ts`), so that
translating a screen is a matter of one place and no library. The new screens (Findings,
Connections, Server and the navigation) do this. The screens that came from Mail (sign-in, the
account page, members) still have their strings inline, and move over when they are translated.

### Where the data lives

Gateweave Cloud keeps its data in the EU. Its D1 databases were created in the `eu` jurisdiction,
and `DURABLE_OBJECT_JURISDICTION=eu` keeps the Durable Objects there, so the rate limits' objects,
which are named after hashed addresses, stay beside them (`apps/web/src/server/jurisdiction.ts`).
An unknown jurisdiction fails loudly rather than count in no jurisdiction at all: the operator
asked for their data to stay somewhere. Each Cloud environment runs its Worker near its database
(`placement` in `wrangler.jsonc`: Warsaw for production, Milan for staging, as `served_by_colo`
showed when each database was made), because every query goes to the database's one primary.
Self-hosters set neither and get Cloudflare's defaults.

### Who owns a deployment

**One account runs the deployment, and decides who else may make an account.** A row in
`deployment` (one row, `id` = 1) names the owner (`owner_id`), says whether sign-up is `open` or
`closed`, and whether the sign-in provider is trusted (`trust_provider`). A second table,
`sign_up_allow`, is the owner's list. `apps/web/src/server/auth/deployment.ts` asks, and the
triggers in `0002_sign_up_hold.sql` hold it. It came from Gateweave Agents, with its tests, and is
owned here now.

- **A new deployment is open.** Its first account becomes the owner
  (`first_account_owns_deployment`). D1 runs writes one at a time, so there is only one first. The
  owner closes sign-up on the Server page.
- **Closed means an address needs a way in.** The first account of a deployment with none; an
  address on the list, or at a domain on it; an address with a pending, unexpired invitation to a
  workspace, from a sender who may still send it (`invitation-sender.ts`, which accepting an
  invitation asks too); or, where the owner trusts the provider, an account made
  through it. GitHub is never trusted that way. People who already have an account sign in as ever.
- **The list holds an address, lowercased, or a domain written with a leading `@`.** A domain
  covers addresses at exactly that domain, which is the part after the last `@`, and not its
  subdomains. Entries are checked with zod at the owner's endpoint
  (`apps/web/src/lib/sign-up-allow.ts`). A note of at most 200 characters is the owner's own. At
  most 5,000 entries, which the endpoint says and the trigger `sign_up_allow_is_capped` holds.
  Taking an entry off lets no more people in; an account it already made stays. It names people
  who may have no account, so it is personal data.
- **Every path that makes an account asks.** `databaseHooks.user.create.before` in
  `auth/config.ts` covers email and password sign-up, GitHub, the sign-in provider and accepting
  an invitation. `mayMakeAccount` is the one function that decides. A `before` hook on
  `/sign-up/email` asks first, so that "that address is taken" does not tell a stranger which
  addresses have an account.
- **The database refuses the rest.** The trigger `user_needs_a_way_in` holds the rule, bar the
  invitation's sender, for a path that forgets to ask, and a missing `deployment` row counts as
  closed. Whether an account comes
  from the provider is known only when its sign-in is linked, which is after the row is written,
  so the hook writes a pass for the address in `sign_up_pass`, good for a minute, and only where
  the owner trusts the provider. With trust on, the trigger lets an insert through only while an
  unexpired pass exists.
- **The refusal says one thing for every address:** "This server takes new accounts by invitation.
  Ask whoever runs it to invite you." With `SIGN_UP_REQUEST_URL` set to an https address, the
  sign-in pages add "Ask for access", which leads there.
- **Everything the owner does needs a recent sign-in** and is the owner's alone: anyone else gets
  the same 404 as for a path that does not exist (`/deployment/*` in `deployment.ts`).
- **The owner's account stays while sign-up is closed.** Without it nobody could open sign-up or
  change the list. `deployment_keeps_its_owner` holds it, and deleting an account says so. While
  sign-up is open the account may go, and ownership passes to the earliest account left
  (`deployment_hands_over_its_owner`).

### Workspaces

Workspaces are Better Auth organizations. Members have a role: `owner`, `admin` or `member`.
What only owners and admins may do is decided with `isAdminRole` (`apps/web/src/lib/roles.ts`),
never by comparing a role with `member`. A role this version does not know counts as a member's,
the least there is. Every server function that touches a workspace starts at `currentMember`, and
a non-member gets the same "not found" as a missing workspace.

Two triggers on `member` (`apps/web/migrations/0001_owner_triggers.sql`) make sure a workspace
keeps an owner however a row comes to change, because the plugin and the account deletion endpoint
both count owners and then act, and two owners leaving at once could each see the other still
there. They let go of a workspace that is being deleted, which is why
`beforeDeleteOrganization` deletes the organization row first and its members follow by cascade.

### Signing in through a provider

With `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` set, Guard is a client of an OpenID
Connect provider, through Better Auth's `generic-oauth` plugin
(`apps/web/src/server/auth/oidc-sign-in.ts`). What comes out of it is an account row and an
ordinary session, so nothing past the sign-in page knows the difference. Gateweave Track,
Agents and Mail have the same code, and the same reasons.

- **Discovery waits until someone needs it.** The plugin's `init` waits for the provider's discovery
  document with no time limit, and every request to a new isolate waits for `init`, so a slow
  provider would stop password sign-in and every session check. Guard replaces `init` so that each
  isolate starts as the plugin does after a failed discovery, which it retries, within 10 seconds,
  for a request that names the provider. That sets a field of the plugin's that is not public, so an
  upgrade that moves it fails the tests rather than the deployment.
- **Linking is never assumed.** The provider is not in `trustedProviders`, so an existing account
  links only when the provider says the address is verified and Guard's account has verified it
  too. Anything but a JSON `true` in `email_verified` counts as unverified. A user who already has
  an account at the provider is given no second one, whatever the address says.
- **Guard keeps no tokens of the sign-in.** It signs people in and never acts for them at the
  provider, so the account hook clears them all, and the ID token too, as soon as it has served its
  purpose. The same goes for signing in with GitHub. (Tokens for the accounts and repositories
  Guard will read are another matter, and are sealed: see "Connections, scans and findings".)
- **The provider can end sessions.** `POST /api/auth/backchannel-logout/oidc` takes a logout token,
  checked against the provider's keys: issuer, audience, at most 5 minutes old, the logout event and
  no nonce. A session row keeps the `sid` of the ID token it came from (`session.oidc_sid`, never
  sent to the browser). Once a token has arrived it is seen through with `waitUntil`, even if the
  provider stops waiting.
- **Signing out of Guard stays in Guard.**

### Deleting an account

People delete their own account on `/settings/account`, through `POST /api/auth/account/delete`
(`apps/web/src/server/auth/delete-account.ts`). Better Auth's `/delete-user` stays off: it lets
someone with a password through without it.

- **What it asks for.** A session from the last day, and the password if the account has one.
  Better Auth's `/unlink-account` is disabled, because it removes a password on a recent session
  alone. So are the other routes it offers any session and the app has no use for. The list is
  `disabledPaths` in `apps/web/src/server/auth/config.ts`, and
  `apps/web/src/server/auth/routes.test.ts` fails when an upgrade adds a route to what answers, so
  someone decides about it.
- **A workspace keeps an owner.** The only owner of a workspace is refused and told which.
- **The deployment keeps its owner while sign-up is closed.** See "Who owns a deployment".
- **D1 goes in one batch:** the user is deleted and the invitations addressed to them are taken.
  Foreign keys take the sessions, sign-ins, memberships and the invitations they sent. A trigger's
  refusal leaves everything in place.

### Confirming an address

With email on, a new account is sent a link that confirms its address
(`apps/web/src/server/auth/confirm-address.ts`). Accepting an invitation asks for a confirmed
address, so what confirms one is kept narrow.

- **Opening the link changes nothing.** It leads to `/verify-email`, with the token after the `#`,
  which no request carries. Mail scanners open links too, so only a press counts. Better Auth's own
  `GET /api/auth/verify-email` would confirm and sign in, so a hook sends it to the same page, which
  is also where links sent before the page existed end up.
- **The button confirms, with a second proof.** `POST /api/auth/confirm-address` takes the token
  from someone signed in to that very account, or with its password, at the sign-in form's three
  tries per 10 seconds. It makes no session: someone who was signed out goes on to sign in.
- **Changing addresses is off** (`user.changeEmail`). Better Auth uses the same endpoint for it, and
  the page takes no such link. Turning it on needs a page for it first.
- **A reset by mail takes the account over.** It replaces the password and ends every session. When
  the address was never confirmed, it also removes sign-ins through a provider and what apps were
  granted (`reset-unconfirmed.ts`). Workspaces stay as they are, with their members. On a
  confirmed account a reset leaves the provider and the apps in place.

### Changing a name or password

People change both on `/settings/account`, through Better Auth's `/update-user` and
`/change-password`, and what stands behind either may be a stolen cookie. The rules are in
`apps/web/src/server/auth/account-changes.ts` and the hooks of `config.ts`.

- **A rename takes a name and nothing else:** 1 to 100 characters once trimmed, which sign-up keeps
  to as well. The route would otherwise set a picture too, whose address everyone in someone's
  workspaces fetches. It allows ten a minute.
- **A new password needs the current one,** at five tries a minute from one client address, and
  sends the person an email, which may be how they first hear that someone else has it.
- **Tries at a password are also held per person,** since a stolen cookie can be sent from many
  addresses (`apps/web/src/server/auth/password-tries.ts`). This and deleting an account share an
  allowance of 10 at once, refilling over an hour, within 30 that refill over a day. Only a request
  with a session for that account spends it, so nobody can lock a person out with their address
  alone, and signing in is not part of it.
- **It ends every session,** whatever the request asks, since whoever knew the old password may be
  why it is changing and may be the one asking.

### When a guard cannot read the session

Hooks in front of endpoints of Better Auth's or of a plugin decide by the session the request came
with: who sees a workspace's invitations, and the tries at a password that one person's sessions
share in front of changing a password and deleting an account. Each leaves a request with no
session to the endpoint, which answers 401 by itself. So each steps aside only when it is known
that nobody is signed in, and reads the session through `sessionOf`
(`apps/web/src/server/auth/session-of.ts`):

- **No session cookie**, or one this server did not sign, is nobody, and the endpoint answers as
  it does. Nothing more is asked of the database.
- **A cookie whose session the database does not have, or has as ended,** is nobody too: the
  person signed out, or was signed out. That costs one more read, for a request that is refused
  anyway, and signing in again works as ever.
- **A cookie whose session could not be read** is refused with 500, like any other request whose
  query failed, and the reference is in the log. The endpoint is never reached, so nothing is
  changed and nothing is listed.

With the database answering, a hook reads the session once, as before, and decides as before.
The signed session cookie is the only thing these endpoints take for a session: there is no
cookie cache and no bearer plugin, and the tokens and keys of `/mcp` are checked by its own
gateway.

## Not built yet

This is where it is going, and it may change. What is above stays as it is: one Worker for the UI,
the API and auth, with D1 for accounts and workspaces.

- **More ways to be told.** Email and the badge are built (see "Notifications"). Slack, webhooks,
  choices per severity or connection, and a push to a phone are not, and neither is an alert the
  moment a "Scan now" finishes: it goes with the next hourly run.
- **More rules from configuration and traffic.** A finding for managed rules being off waits for a
  measurement of which insight class says so. Until then the Protection page shows it. Guard does
  not yet read account-level rulesets, DDoS overrides or Super Bot Fight Mode's settings.
- **Token links with the permissions ticked** wait for Cloudflare to document the template keys of
  the WAF, Bot Management and Security Center Insights permissions.
- **More for actions.** "File in Track" and "Ask Agents for a fix" through a Track label are built
  (see "Actions"). Not built: asking Agents directly, without Track, which would need an Agents
  secret held in Guard; a comment on the Track issue when its finding resolves, so the issue is not
  left open for a problem that is gone; and a GitHub App for opening the fix without Agents.
- **Headless agent keys for MCP.** The MCP server (see "MCP") takes OAuth tokens of people only,
  as Track does for people. Guard has no agent members, so a job or an agent with no browser cannot
  sign in. A key tied to a workspace and a role, like Track's agent members', is the follow-up.
- **More MCP tools.** Filing a finding in Track, bringing a dismissed one back, and listing
  connections and Protection are on the pages and not in MCP yet.
