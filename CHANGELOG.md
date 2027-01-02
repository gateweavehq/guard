# Changelog

Notable changes to Gateweave Guard, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org). Until 1.0, any release may change how things work:
read its entry before updating a self-hosted copy.

Each version's [GitHub release](https://github.com/gateweavehq/guard/releases) carries the same
notes. Publishing a release deploys it.

## [Unreleased]

## [0.19.25] - 2027-01-02

- Sign-in and account buttons answer when the connection drops

## [0.19.24] - 2027-01-02

- Shorten the Guard check's test step

## [0.19.23] - 2027-01-02

- Run the packages' tests side by side

## [0.19.22] - 2027-01-02

- Let the checks run on Depot when CI_RUNNER says so
- Load one small browser for the tests and use half of the cores

## [0.19.21] - 2027-01-01

- Bump oxlint from 1.99.0 to 1.100.0 in the dependencies group

## [0.19.20] - 2027-01-01

- Search finds words in any alphabet and order, without regard to accents, in the findings and in the sign-up list. Findings are also found by connection name or a pasted address.
- `list_findings` takes words to look for. Ctrl K says that it searches open findings only.

## [0.19.19] - 2027-01-01

An alert or a mail that did not go out is seen by the people who run the server.

### Fixed

- **An alert that failed before its mail was tried** is told by the next run, and no longer stops the other workspaces'.
- **`/health/jobs`** has a `mail` entry for sign-in, reset and invitation mail that could not go, and its `scans` entry
  also fails when connections of one kind get no proper answer or account changes could not be stored.
- **The weekly summary** names account changes among what could not be read.

### Changed

- **Pages behind a sign-in and pages with a secret address** tell search engines not to list them, and the public pages
  describe themselves in search results.

All in [#253](https://github.com/gateweavehq/guard/pull/253) and [#254](https://github.com/gateweavehq/guard/pull/254).

### If you run your own

- No database migration and no new setting. An `EMAIL_FROM` that is not an address now fails `notifications` on `/health/jobs`.

## [0.19.18] - 2027-01-01

Moving through a workspace waits less, and somebody locked out finds whom to ask.

### Fixed

- **Moving between a workspace's pages** asks the server once instead of twice.
- **The findings list** shows 50 groups a page instead of up to 500, so a busy workspace's page is about a tenth of its size.
- **File in Track, Ask Agents for a fix and Un-dismiss** show that they are working and take no second press.
- **The sign-in and password pages, and emails about your password or a deleted account,** link the server's legal notice,
  where it has one (`LEGAL_NOTICE_URL`).

All in [#250](https://github.com/gateweavehq/guard/pull/250) and [#251](https://github.com/gateweavehq/guard/pull/251).

### If you run your own

- No database migration and no new setting.

## [0.19.17] - 2027-01-01

A Guard page that is open while Guard is updated says so, instead of failing.

### Fixed

- **A page whose files are gone** loads the new version by itself once. It never does so while a field on it holds text; then it
  says that a newer version is available and offers a reload. This also holds where the browser blocks storage.

### Changed

- The Inter font package is version 6. It comes as WOFF2 only, which every supported browser reads.

All in [#246](https://github.com/gateweavehq/guard/pull/246), [#247](https://github.com/gateweavehq/guard/pull/247) and
[#248](https://github.com/gateweavehq/guard/pull/248).

### If you run your own

- No database migration and no new setting.

## [0.19.16] - 2027-01-01

Guard works from a phone, with the keyboard alone and with a screen reader, and its findings name the day they are about.

### Fixed

- **A button that waits for an answer** keeps the keyboard's focus, and a closed dialog gives it back.
- **The phone's menu** holds the focus, and the navigation can be skipped.
- **A role stepped through with the arrow keys** is saved on leaving the list, not at each step.
- **What is wrong with a form** is said with its fields, and fields no longer make a phone zoom in.
- **A traffic finding** names its day instead of "yesterday". Findings already stored keep their text.
- **The Traffic page** shows the names of countries rather than their codes.
- **An alert** with more findings than it lists says "And 2 more".

All in [#243](https://github.com/gateweavehq/guard/pull/243) and [#244](https://github.com/gateweavehq/guard/pull/244).

### If you run your own

- No database migration and no new setting.

## [0.19.15] - 2027-01-01

Work that stops half-way is finished, and a finding says when its name or its issue is gone.

### Fixed

- **Filing in Track that was cut off** no longer shows "Filing in Track…" for good: the buttons come back, and Guard looks for
  the issue in Track before it files one.
- **A scan that lost its turn**, for example because the token was replaced meanwhile, writes no outcome any more.
- **A webhook that could not be sent at all** stays waiting for up to seven days and does not count as your receiver failing.
- **A source left behind in Track** after connecting failed is named on the Track settings page.
- **A name that is in no zone of your Cloudflare account any more** is shown at low severity and says so. It comes back as it
  was once the zone is there again.
- **An issue that was deleted in Track** is no longer linked. Guard tells you, and you can file the finding again.

All in [#239](https://github.com/gateweavehq/guard/pull/239), [#240](https://github.com/gateweavehq/guard/pull/240) and
[#241](https://github.com/gateweavehq/guard/pull/241).

### If you run your own

- No database migration and no new setting.

## [0.19.14] - 2027-01-01

Asking for a fix and giving a role do what the page says.

### Fixed

- **A fix request** on a finding is refused once the finding is dismissed or resolved, and when its issue is not in the
  Track workspace connected now.
- **A member has one role.** A role change and an invitation take one at a time. Roles already stored stay as they are.

All in [#237](https://github.com/gateweavehq/guard/pull/237).

### If you run your own

- No database migration and no new setting.

## [0.19.13] - 2027-01-01

A notice counts as given only when it went, and is given only while it is true.

### Fixed

- **Alerts, summaries and notices** have a sending allowance of their own, apart from sign-in emails. One that could not go
  is sent by a later run.
- **Webhook calls** that are tried again name only findings that are still open.
- **The email that calls were given up** waits until an owner has a verified address.
- **An account change** read through two connections of a workspace is emailed once.

All in [#234](https://github.com/gateweavehq/guard/pull/234).

### If you run your own

- No database migration and no new setting.

## [0.19.12] - 2027-01-01

Signing out, removing and deleting say what they end.

### Fixed

- **Signing out everywhere** also ends the access of connected assistants. Ending one session does not.
- **The webhook.** A new secret and removing the address ask first. Removing says how many waiting calls are dropped.
- **A leaked credential** is reported again when its connection is removed and added again.
- **Deleting your account** on an open server says who runs the server.

All in [#232](https://github.com/gateweavehq/guard/pull/232).

### If you run your own

- No database migration and no new setting.

## [0.19.11] - 2027-01-01

Signing out leaves nothing behind, and a new workspace says who does the next step.

### Fixed

- **Signing out** opens the sign-in page as a new document, so nothing of the last person stays on a shared computer.
- **First steps.** A member who cannot connect an account is told to ask an owner or admin. The confirmation link can be
  sent again, and the password length is said before the press. The guides name Node 26.
- **Notifications.** An account whose address is not verified is told that no mail is sent to it, and can verify it there.

All in [#228](https://github.com/gateweavehq/guard/pull/228), [#229](https://github.com/gateweavehq/guard/pull/229) and [#230](https://github.com/gateweavehq/guard/pull/230).

### If you run your own

- No database migration and no new setting.

## [0.19.10] - 2027-01-01

Findings stay right when Cloudflare answers short, and confirming an address now takes a press.

### Fixed

- **Confirming an address.** The link in a verification mail opens a page, and the address is confirmed there by a press,
  in the account's own session or with its password. Links already sent keep working. Resetting the password of an account
  whose address was never confirmed also removes its other sign-ins and what apps were granted.
- **Findings** no longer count as resolved when Cloudflare lists no zone, as after a lost token permission. The connection
  says what may be missing.
- **Scans.** A request to Cloudflare ends after 30 seconds. Scans and Monday summaries stay inside the Worker's limits with
  many connections, and go on in the next hour.
- **Track issues.** When the answer to filing one was lost, the next click looks for it before it makes another.
- **Invitations** count only while whoever sent them may still invite. A new password also ends connected assistants.
- **Pages** no longer fail for everyone after a visitor left while the first one loaded.
- **Texts.** The consent page and the guides name everything an assistant can read and the optional Cloudflare permission.

All in [#221](https://github.com/gateweavehq/guard/pull/221), [#222](https://github.com/gateweavehq/guard/pull/222), [#223](https://github.com/gateweavehq/guard/pull/223),
[#224](https://github.com/gateweavehq/guard/pull/224), [#225](https://github.com/gateweavehq/guard/pull/225) and
[#226](https://github.com/gateweavehq/guard/pull/226).

### If you run your own

- Migration `0028` runs with the deploy and only adds an index. No new setting.

## [0.19.9] - 2027-01-01

Dates now say exactly which day they mean.

### Fixed

- **Expiry days.** A certificate that ends 36 hours from now read "in 2 days" when that was tomorrow. Days are now counted
  by the calendar, in your time zone.
- **The year.** A date outside this year now shows its year, so "first seen Jan 1, last seen Jan 1" can no longer hide a
  year between them.
- **The Monday summary** says that its traffic week is seven days in UTC.

All in [#219](https://github.com/gateweavehq/guard/pull/219).

### If you run your own

- No migration and no new setting.

## [0.19.8] - 2027-01-01

A scheduled job now shows as failed when Guard itself could not do its work, and no longer because of one customer's setting.

### Fixed

- **Scans, credential impacts, reports and webhooks** fail in `GET /health/jobs` when a stored token will not open, a result
  cannot be written or nothing at all could be scanned. They used to read "ok" after such a night.
- **Other people's faults stay theirs.** A revoked token, a webhook receiver that answers badly or an address the mail service
  refuses no longer fails a job. The workspace still sees it.
- **A failure stays visible** until the same work went well. A run with nothing to do does not clear it.
- **Credential impacts** are read every hour again, where a feed due just after the hour was read every second hour.
- A wrong `BETTER_AUTH_URL` no longer stops the jobs after it.

All in [#217](https://github.com/gateweavehq/guard/pull/217).

### If you run your own

- No migration and no new setting.

## [0.19.7] - 2027-01-01

An alert that no mail server takes is no longer lost, and you can watch the scheduled jobs from outside.

### Added

- **`GET /health/jobs`** says for each scheduled job when it last ran and whether it worked: names, ages and states, nothing
  else. It answers 200 when all are well and 503 otherwise, so any monitor can watch it.
- **Webhooks.** When Guard gives up on a webhook after a day, the workspace's owners get one mail about it.

### Fixed

- **Alerts.** A mail that was refused for every recipient was not sent again. It now goes out the next hour, together with
  whatever else waits. One that reached somebody is not sent twice.
- **Scans.** The hourly run scans as many due connections as fit, and a scan that never finished no longer holds up the
  others.
- **Scheduled jobs.** A failure in one workspace or one table no longer stops the rest.

All in [#215](https://github.com/gateweavehq/guard/pull/215).

### If you run your own

- Migration `0027` only adds to the database and runs with the deploy. The version before still works on it. No new setting.

## [0.19.6] - 2027-01-01

One press makes one invitation and one membership, also when two requests arrive at the same moment.

### Fixed

- **Invitations.** Two at once to one address sent two mails. There is now one open invitation for an address, and one that
  ran out makes way for a new one.
- **Members.** Somebody who accepted two invitations could be a member twice, and removing the member left the second
  membership in place. A person is now a member once.

All in [#213](https://github.com/gateweavehq/guard/pull/213).

### If you run your own

- Migration `0026` runs with the deploy. If your database already holds such twins, the membership with the most rights
  stays and the other is deleted. Of two open invitations the one that lasts longest stays, and the others are marked
  canceled.
- No new setting.

## [0.19.5] - 2026-12-31

A search in the server settings says so when it gets no answer.

### Fixed

- **Server settings.** A search that got no answer, for example without a connection, showed nothing. The page now says
  that it did not work. ([#211](https://github.com/gateweavehq/guard/pull/211))

## [0.19.4] - 2026-12-31

Daily traffic counts now go after 90 days even when a Cloudflare connection can no longer be read.

### Fixed

- **Old traffic counts.** Counts older than 90 days were deleted only after a read that worked. A connection with a
  revoked token kept them until somebody removed it. The daily run now deletes them for every connection.
  ([#209](https://github.com/gateweavehq/guard/pull/209))
- **Hourly alerts read less.** The search for newly raised findings uses an index of open findings instead of reading
  all of them. ([#209](https://github.com/gateweavehq/guard/pull/209))

### If you run your own

- One migration, `0025`, which only adds an index. No new setting.

## [0.19.3] - 2026-12-31

A visitor who leaves early can no longer cause errors for others.

### Fixed

- **Errors after a cancelled page.** When someone left while the server was still setting up, sign-in and stored secrets
  could fail for later requests of the same server instance.
  ([#205](https://github.com/gateweavehq/guard/pull/205), [#206](https://github.com/gateweavehq/guard/pull/206))

### If you run your own

- No migration and no new setting.

## [0.19.2] - 2026-12-31

Names in invitation emails no longer turn into links.

### Changed

- **Names.** A new or changed account or workspace name that holds a web address is refused, with a sentence that says
  so. Names stored earlier stay, and are written in emails without a link.

### Fixed

- **Invitation emails.** Each email counts towards its sender's 100 a day, also when an invitation is sent again. More
  invitations still work as links. ([#203](https://github.com/gateweavehq/guard/pull/203))

### If you run your own

- No migration and no new setting.

## [0.19.1] - 2026-12-31

Guard now says when something was not checked, and no longer calls old findings new.

### Fixed

- **"Everything is in order" is said only when everything was checked.** The Findings page and the Monday summary name
  the connections that could not be read. ([#200](https://github.com/gateweavehq/guard/pull/200))
- **A finding that became critical or high later** is now mailed.
- **After a long series of failed scans**, new findings are mailed again.
  ([#201](https://github.com/gateweavehq/guard/pull/201))
- **A finding that came back** can be filed as an issue again.
- **Unsubscribing from alerts** also stops mails about account changes and credential incidents. The page now says so.
- **Traffic and Account changes** say how far they have read, not that nothing happened.

### If you run your own

- No migration.

## [0.19.0] - 2026-12-31

Guard shows what changed in a connected Cloudflare account, and emails the changes that matter.

### Added

- **What changed in the account.** The Connections page lists changes of the last 90 days: API tokens, members,
  rules, DNS records, TLS settings and Access. It says what kind of change it was, in which product and when, and
  links to Cloudflare's own log. Guard does not store who made it. This needs one more read permission on the
  connection's token, "Account › Audit Logs › Read". Without it, the page says that nothing was read.
  ([#195](https://github.com/gateweavehq/guard/pull/195))
- **An email for the changes that matter.** The alert email also names an API token created or changed, a member
  added or changed, a rule or ruleset deleted or switched off, and a DNS record that is no longer proxied. The
  same people get it, with the same switch, at most once an hour. An account's first read sends nothing.
  ([#196](https://github.com/gateweavehq/guard/pull/196))

### Upgrade

- Migrations 0023 and 0024 only add a table and columns. There is no new variable, secret or binding.
- Existing connections work as before. To see changes, add the permission to the token in Cloudflare.
- You can go back to 0.18.0: the list and its emails then stop, and nothing else changes.

## [0.18.0] - 2026-12-31

Guard can call an address of yours when a scan finds something serious, and it asks your site before it
says that HTTPS is off.

### Added

- **A webhook for new findings.** An owner or admin can give the workspace one https address, on the
  Notifications page. After the hourly run, Guard sends it the new critical and high findings in one signed
  call, so that a script or an agent can start on them. It is off until you add an address. The page can send
  a test, make a new secret and remove the address. The signature is the one Gateweave Track uses, so one
  receiver serves both; [the guide](https://github.com/gateweavehq/guard/blob/main/docs/webhooks.md) shows how
  to check it. ([#193](https://github.com/gateweavehq/guard/pull/193))

### Fixed

- **Fewer false reports about HTTPS and HSTS.** Guard repeated the zone's setting, so a site that redirects to
  https or sends HSTS by itself was listed as unsafe. A scan now asks the site first and closes the finding
  with a note when the site does it. A site that does not answer stays listed, at low severity.
  ([#192](https://github.com/gateweavehq/guard/pull/192))

### Upgrade

- Migrations 0021 and 0022 only add columns and tables. There is no new variable, secret or binding.
- A scan now sends at most one plain and one secure request to each name with such a finding, and never
  follows a redirect.
- You can go back to 0.17.0. The webhook then stops, and the findings it closed come back with the next scan.

## [0.17.0] - 2026-12-31

An assistant can ask how each of your sites is protected, and a daily scan keeps its hour.

### Added

- **`protection_summary` for assistants.** Over MCP, an assistant can read the protection settings of each
  zone that Guard last saw, together with when it saw them. It only reads, and only what a member of the workspace
  sees on the page. ([#189](https://github.com/gateweavehq/guard/pull/189))

### Fixed

- **A daily scan no longer moves back by an hour every day.** The next scan was due a minute after the hourly run
  had passed, so it waited for the next one. The run now takes what is due within ten minutes.
  ([#190](https://github.com/gateweavehq/guard/pull/190))

### Upgrade

There is no migration, and no new variable, secret or binding. You can go back to 0.16.2 and lose nothing.

## [0.16.2] - 2026-12-31

A person keeps to one account at the sign-in provider.

### Security

- **One provider account for each person.** If you sign in through an OpenID Connect provider, a
  second provider account with the same address is refused, and the sign-in page says what to do.
  Joining a password account for the first time works as before.
  ([#187](https://github.com/gateweavehq/guard/pull/187))

### Upgrade

There is no migration, and no new variable, secret or binding. Going back to 0.16.1 loses nothing.

## [0.16.1] - 2026-12-31

Guard no longer reports server errors for host names that somebody only guessed.

### Fixed

- **Requests for host names nobody made no longer count as a site's server errors when Guard's token
  may not read DNS.** Guard now asks public DNS whether the name exists, so no permission has to be
  added. ([#184](https://github.com/gateweavehq/guard/pull/184))

### Security

- **Two packages that Guard is built with are updated** to versions without known problems.
  ([#183](https://github.com/gateweavehq/guard/pull/183))

## [0.16.0] - 2026-12-30

The Findings page shows more at once, and a problem keeps its one Track issue when a repository changes its package manager.

### Added

- **Findings says how many findings are in its groups, and when the last scan ran.** Each group names
  three of its sites. Open it for every site with its dates and actions.
  ([#180](https://github.com/gateweavehq/guard/pull/180))
- **On a phone the filters fold behind one button,** with the number of active filters. Search stays in
  view, and more findings fit on the screen. ([#180](https://github.com/gateweavehq/guard/pull/180))

### Fixed

- **Labels on Findings are easier to read** in the light and the dark theme.
  ([#180](https://github.com/gateweavehq/guard/pull/180))
- **Moving from one lockfile to another keeps one Track issue.** Guard could close the issue and open a
  second one for the same problem. A problem fixed after the move is now reported as fixed once.
  ([#176](https://github.com/gateweavehq/guard/pull/176), [#178](https://github.com/gateweavehq/guard/pull/178))

### If you run your own

- One database migration, `0020`, adds an empty column to `finding`. `bun run deploy` applies it. You
  can go back to 0.15.1, which ignores the column.

## [0.15.1] - 2026-12-30

### Fixed

- **The menu on a phone says whether it is open, and Escape closes it.** A screen reader heard the
  same words before and after the button was pressed.
  ([#173](https://github.com/gateweavehq/guard/pull/173))
- **Clicks work while a page switches to your local time.** If the time on a page changed as it
  opened, Guard could redraw the page and miss your first click. This also affected the time a
  finding was first seen.
  ([#163](https://github.com/gateweavehq/guard/pull/163), [#166](https://github.com/gateweavehq/guard/pull/166))
- **Numbers keep the same format as the page opens.** On Traffic, Findings, Connections and
  Settings, a count such as 1,234 now keeps its comma regardless of your browser language.
  ([#166](https://github.com/gateweavehq/guard/pull/166))

### If you run your own

- No database migration or configuration changes are needed. You can go back to 0.15.0.

## [0.15.0] - 2026-12-26

Ctrl K finds pages, settings and findings, and the server error finding leaves out names that do not
exist.

### Added

- **Ctrl K opens a search over pages, settings and findings.** On a Mac it is ⌘K.
  ([#158](https://github.com/gateweavehq/guard/pull/158))

### Fixed

- **Requests for names without a DNS record no longer count as server errors.** Scanners ask for
  names such as `dev.example.com` that a zone does not have, and Cloudflare answers with 530. The
  finding reported them as a fault of the site. This uses the optional permission Zone > DNS > Read;
  without it every error counts, as before.
  ([#161](https://github.com/gateweavehq/guard/pull/161))
- **The DNSSEC check begins at another zone each day.** With many zones it ended at its limit on the
  same ones every time, and the others were never read.
  ([#159](https://github.com/gateweavehq/guard/pull/159))

### If you run your own

- There is no migration, and no new variable, secret or binding, so you can go back to 0.14.1
  without losing anything.

## [0.14.1] - 2026-12-26

### Fixed

- **A search without a hit no longer says that everything is in order.** On the Findings page, a
  search that matched nothing showed "No open findings. Everything Guard reads from your connections
  is in order.", also with findings open. It now says "No findings match."
  ([#154](https://github.com/gateweavehq/guard/pull/154))

### If you run your own

- There is no migration, and no new variable, secret or binding, so you can go back to 0.14.0
  without losing anything.

## [0.14.0] - 2026-12-26

The same problem on several sites is now one row, and the list can be searched.

### Added

- **One row for the same finding of several sites.** Open the row to see every site it concerns. A
  search box above the list finds a problem or a site by name.
  ([#152](https://github.com/gateweavehq/guard/pull/152))
- **`list_findings` on MCP says how many `groups` there are** beside `total`, which still counts
  findings. `limit` and the cursor now count groups, and a group is never split over two answers, so
  one answer can hold more findings than `limit`.
  ([#152](https://github.com/gateweavehq/guard/pull/152))

### Fixed

- **A long search text on the sign-up list works.** Text over about 50 bytes ended in an error.
  ([#152](https://github.com/gateweavehq/guard/pull/152))

### If you run your own

- There is no migration, and no new variable, secret or binding, so you can go back to 0.13.2
  without losing anything.

## [0.13.2] - 2026-12-26

Fewer false alarms from scans for host names that do not exist, and pages that load less.

### Fixed

- **A scan for invented host names no longer looks like a broken site.** Cloudflare answers a name
  with no server behind it with 530, so a scan that asked for `app.<your zone>` could raise "8.6% of
  visitor requests ended in a server error" while no visitor met one. A 530 on a host name without a
  DNS record is now left out of the errors and of the visits. This needs Zone › DNS › Read, the
  optional permission the DNSSEC check uses; a token without it counts every error, as before.
  ([#147](https://github.com/gateweavehq/guard/pull/147))

### Changed

- **Every page loads about 24 kB less JavaScript (gzip).** The library that checks input on the
  server is no longer sent to the browser. ([#146](https://github.com/gateweavehq/guard/pull/146))

### If you run your own

- There is no migration, and no new variable, secret or binding, so you can go back to 0.13.1
  without losing anything.
- To get the first fix, check that the token of your Cloudflare connection has Zone › DNS › Read.

## [0.13.1] - 2026-12-25

A fix for the tab's title: the sign-in page and the other pages no longer show the title of the page
before them.

### Fixed

- **The tab names the page you are on.** After leaving a page with its own title, such as an
  invitation or a workspace page, for the sign-in page or another page with a fixed title, the tab
  kept the earlier title, and a screen reader announced that as the page's name. Each page now gives
  its title to the router, so the tab follows every move, back and forward included.
  ([#143](https://github.com/gateweavehq/guard/pull/143))

### If you run your own

- There is no migration, and no new variable, secret or binding, so you can go back to 0.13.0
  without losing anything.

## [0.13.0] - 2026-12-24

**Before you update a copy that Workers Builds deploys:** this release builds with Bun. If the build
command under the Worker's Settings › Build starts with `pnpm`, change it to `npm run build` and the
deploy command to `npm run deploy` first. Both also work with the release you run now. Otherwise the
build stops and your copy keeps its old version. See
[Updating](https://github.com/gateweavehq/guard/blob/main/docs/self-hosting.md#updating).

Guard is now installed and run with Bun 1.5 instead of pnpm. A finding filed in Track keeps its issue
when a repository changes its package manager.

### Changed

- **Built with Bun.** `bun install` and `bun run deploy` take the place of `pnpm install` and
  `pnpm run deploy`, and `bun run wrangler` that of `pnpm wrangler`. Node.js stays: Wrangler, the
  build and the tests run on it. A new version of a package still has to be 14 days old before an
  install takes it. See [docs/bun.md](https://github.com/gateweavehq/guard/blob/main/docs/bun.md).
  ([#128](https://github.com/gateweavehq/guard/pull/128))
- **Dependencies:** Wrangler 4.173.0 and Miniflare 5.20261208.0, which build, deploy and test Guard.
  ([#134](https://github.com/gateweavehq/guard/pull/134))

### Fixed

- **A Track issue stays with its finding when the lockfile changes.** After a move from npm or pnpm
  to Bun, a finding that someone had filed in Track came back as a new finding without its issue, and
  filing it again made a second one. The new finding now takes over the issue, who filed it and
  whether a fix was asked for, under the same conditions as a dismissal in 0.12.0. Findings that
  reach Track as events still clear under the old lockfile and open under the new one.
  ([#133](https://github.com/gateweavehq/guard/pull/133))
- **An update no longer stops at `CHANGELOG.md`.** When a copy made with the Deploy button conflicts
  in that file, the update script takes the release's version and goes on. Conflicts in other files
  still stop it. ([#137](https://github.com/gateweavehq/guard/pull/137))

### If you run your own

- Install [Bun](https://bun.com/docs/installation) 1.5 if you deploy from the command line, then run
  `bun install` and `bun run deploy`. The first `bun install` replaces what pnpm put in
  `node_modules`.
- There is no migration, and no new variable, secret or binding, so you can go back to 0.12.0 without
  losing anything.
- If you take Dependabot's pull requests: it leaves entries out of `bun.lock`. `bun run repair:lock <PR>`
  makes the lock again. ([#135](https://github.com/gateweavehq/guard/pull/135),
  [#136](https://github.com/gateweavehq/guard/pull/136),
  [#138](https://github.com/gateweavehq/guard/pull/138))

## [0.12.0] - 2026-12-24

Repositories that use Bun are checked for vulnerable packages, and a finding you dismissed stays
dismissed when a repository changes its package manager. No migration.

### Added

- **Guard reads `bun.lock`.** The packages in it are checked against OSV as those in
  `package-lock.json`, `npm-shrinkwrap.json` and `pnpm-lock.yaml` are. Until now a repository on Bun
  was not checked. Guard reads lockfile versions 0 to 3, up to the one Bun 1.5 writes.
  **Not covered:** `bun.lockb`, the binary file from before Bun 1.2, and packages that come from git, a
  tarball address or a local folder. The connections page says when a repository has a lockfile that
  Guard did not read. ([#129](https://github.com/gateweavehq/guard/pull/129))

### Fixed

- **A dismissal stays when the lockfile changes.** A finding belongs to one lockfile, so after a move
  from npm or pnpm to Bun the same problem came back as a new, open finding. The new finding now takes
  over the dismissal with its reason, when the old lockfile is gone and the new one is in the same
  folder. While both files are there, each is judged on its own. A finding that was filed in Track and
  not dismissed is still a new finding after the move.
  ([#130](https://github.com/gateweavehq/guard/pull/130))

### If you run your own

- No migration, variable, secret or binding changes. Update as usual.
- **Repositories that already use Bun can get new findings** at their next scan, within a day or on
  "Scan now", and the alerts that go with critical and high ones.

## [0.11.0] - 2026-12-24

Alerts and weekly summaries go only to members whose address is verified. The connections page now
says when a scan did not check a repository's dependencies, instead of saying the scan went well.
One migration, which a deploy applies: `0019_lockfiles_outcome`.

### Security

- **Alerts and summaries need a verified address.** Alerts about new serious findings and the Monday
  summary went to every member whose settings asked for them, verified or not. Where sign-up is open,
  someone could join with another person's address, and Guard would mail that person the workspace's
  findings. These emails now require `email_verified`, as credential-impact notices already did.
  **Members who never verified their address stop getting them** until they do.
  ([#120](https://github.com/gateweavehq/guard/pull/120))

### Fixed

- **A scan that did not check a repository's dependencies says so.** The page said "The last scan went
  well." when a GitHub repository had no lockfile, or only lockfiles Guard does not read (`yarn.lock`,
  `bun.lock`, `bun.lockb`, `deno.lock`), or one too large to read, or a file list GitHub cut short. It
  now says "The last scan ran, but did not check everything:" and names which.
  ([#119](https://github.com/gateweavehq/guard/pull/119))
- **`list_findings` names every kind of finding.** The MCP tool's description, and `docs/mcp.md`, now list
  the API token, DNSSEC, traffic spike and credential-incident kinds, so an assistant can filter by
  them. ([#121](https://github.com/gateweavehq/guard/pull/121))

### If you run your own

- **Migration `0019_lockfiles_outcome`** adds `connection.lockfiles_outcome`, a nullable text column.
  `pnpm run deploy` applies it. Connections show the new wording after their next scan.
- **Before updating:** members with an unverified address stop getting alerts and summaries. To see who
  that affects, run
  `SELECT email FROM user WHERE email_verified = 0` on the D1 database. No variable, secret or binding
  changes.

## [0.10.1] - 2026-12-24

A small release: pages now tell the browser that they use no camera, microphone, location, payment or
USB, and the script that updates a self-hosted copy handles two more cases. No migration.

### Security

- **Browser features denied on pages.** Every page is sent with
  `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`. Guard uses none
  of these, so a script that got into a page cannot ask for them.
  ([#117](https://github.com/gateweavehq/guard/pull/117))

### Fixed

- **Updating a self-hosted copy after diverging tags.** `scripts/update-copy.mjs` merges against the
  installed release itself, also when that release's tag is not an ancestor of the next one.
  ([#109](https://github.com/gateweavehq/guard/pull/109))
- **A manual copy update can be checked before it is committed.** After resolving conflicts,
  `update-copy.mjs --check-staged <version>` checks offline that the staged update keeps the copy's
  top-level Worker and D1 settings, refuses duplicate D1 bindings and finds left-over conflict
  markers. `docs/self-hosting.md` describes the steps. ([#110](https://github.com/gateweavehq/guard/pull/110))

### Changed

- **Dependencies must be 14 days old.** A frozen install refuses any dependency version published
  less than 14 days earlier, as in the other Gateweave repositories.
  ([#115](https://github.com/gateweavehq/guard/pull/115), [#108](https://github.com/gateweavehq/guard/pull/108))

## [0.10.0] - 2026-12-19

Guard now runs two checks of its own next to Cloudflare's Security Insights: account API tokens that
never expire or are no longer used, and zones whose DNSSEC is off, stuck pending or in error. Both
need an optional read permission and stay silent without it. There is one additive migration, which
a deploy applies.

### Added

- **Account API tokens.** Each scan of a Cloudflare connection lists the account's API tokens and
  raises `api_token_no_expiry` (moderate) for an active token with no expiry, and `api_token_unused`
  (low) for one last used more than 90 days ago, or never used and made more than 30 days ago. Only a
  token's id, status and dates are kept: never its name, policies, IP conditions, creator or any part
  of its value. It needs Account > Account API Tokens > Read, which is optional; without it, or when
  any page of the list fails, the token findings are held, neither raised nor closed.
  ([#105](https://github.com/gateweavehq/guard/pull/105))
- **DNSSEC of the account's zones.** For each zone, Guard reads the DNSSEC state and raises
  `dnssec_off` (low), `dnssec_pending` (low, after 7 days pending), `dnssec_ds_left` (moderate,
  DNSSEC off but the DS record still at the registrar for more than 7 days) or `dnssec_error`
  (moderate). Only the state and its date are kept. It needs Zone > DNS > Read on all zones, which is
  optional; the connections page says when it is missing. A zone that cannot be read, an incomplete
  or contradictory zone list, or a pending state with no date keeps the existing findings as they are. Requests run
  with bounded concurrency inside a time budget, so a slow account cannot hold up the scan.
  ([#106](https://github.com/gateweavehq/guard/pull/106))

### Fixed

- **Dates in the page's language.** Relative times and dates follow the UI language instead of the
  browser's, so an English page no longer shows German dates, and the server and browser render in
  the same language. ([#103](https://github.com/gateweavehq/guard/pull/103))
- **The permission "Scan now" names.** When Cloudflare refuses the account-level scan, Guard now
  names Account > Security Center Insights > Edit, as Cloudflare documents, instead of Zone Settings
  Write. ([#103](https://github.com/gateweavehq/guard/pull/103))

### If you run your own

- **One migration applies at deploy.** `0018` adds a nullable `connection.dnssec_outcome` column.
  It is additive and needs no backfill.
- To turn on the new checks for a self-hosted copy, add the two optional read permissions to the
  Cloudflare token; `docs/self-hosting.md` lists them.

## [0.9.0] - 2026-12-18

"Scan now" asks Cloudflare to run its own scan first, so a fix can show up within minutes instead of
at Cloudflare's next scheduled refresh, and Guard raises a finding when a zone's visitors meet
server errors. There is no migration in this release.

### Added

- **"Scan now" starts Cloudflare's own scan.** For a Cloudflare account, "Scan now" on the page and
  the MCP `start_scan` tool start one on-demand Security Center scan, wait up to a minute for it,
  then read the insights as before. A scan already running is waited on instead of starting
  another (one started less than 30 minutes ago; an older one counts as stuck), and nothing starts once the account's 5 scans a day are used. When Cloudflare refuses
  for lack of permission, Guard says so and links to how to allow it; it never asks for or widens a
  permission by itself. A refused or rate-limited start is never retried. Daily scans and the scan
  after connecting still start nothing. ([#98](https://github.com/gateweavehq/guard/pull/98))
- **Server errors raise a finding.** Guard raises a finding when at least 100 visitor requests to a
  zone, and at least 1% of the previous day's total, ended in a server error.
  ([#95](https://github.com/gateweavehq/guard/pull/95))

## [0.8.1] - 2026-12-12

Guard's runtime dependencies moved to newer patch and minor versions, with the Better Auth packages
kept on one version. There is no migration in this release.

### Changed

- **Runtime dependencies moved.** These are the packages in the Worker's `dependencies` that
  changed, and the ones to read the release notes of if you run your own copy
  ([#93](https://github.com/gateweavehq/guard/pull/93)):
  - `better-auth`, `@better-auth/core`, `@better-auth/mcp` and `@better-auth/oauth-provider`:
    1.7.29 to 1.7.30. Every `@better-auth/*` package in the lockfile is on 1.7.30.
  - `jose`: 6.2.19 to 6.3.1
  - `@modelcontextprotocol/server`: 2.4.0 to 2.5.0
  - `@tanstack/react-router`: 1.170.46 to 1.171.0
  - `@tanstack/react-start`: 1.170.0 to 1.170.1
  - `radix-ui`: 1.8.1 to 1.8.4
  - `lucide-react`: 1.85.0 to 1.89.0
  - `tailwind-merge`: 3.7.2 to 3.7.3
  - `@fontsource-variable/inter`: 5.3.0 to 5.3.1

  The change touches no migration and no schema file.
- **Development tooling moved too,** which affects building and testing but not what runs: Wrangler
  4.170.0 to 4.171.1, Vite 8.4.0 to 8.4.2, `@cloudflare/vite-plugin` 1.70.2 to 1.72.1, Biome
  2.6.9 to 2.6.10, `@vitejs/plugin-react` 6.3.0 to 6.3.1, `@modelcontextprotocol/client` 2.4.0 to
  2.5.0, `@tanstack/router-cli` 1.168.1 to 1.168.2 and `@tanstack/react-router-devtools` 1.167.4
  to 1.167.5.

### If you run your own

- No migration, variable or secret. Deploy as usual, with `pnpm install` first so the new
  dependency versions are installed.
- Nothing in the diff adds or renames a binding, a variable or a secret.

## [0.8.0] - 2026-12-09

Guard can send credential incident impact updates, an assistant can read the health of each
connection through MCP, and remediation guidance that Cloudflare gives only as a key is now
explained. This release has three migrations, which a deploy applies; the first rebuilds the
findings table.

### Added

- **Credential incident impact updates.** An opt-in feed reads one bounded credential impact report
  for a private repository and sends a readable summary of each material change through Guard's
  hourly alert path. Sending needs the workspace's pilot binding, an owner or admin who has opted
  in, and a verified member address whose alert preference allows it. Guard records every attempt
  per recipient and revision, and a send whose outcome is uncertain is settled without a retry.
  ([#80](https://github.com/gateweavehq/guard/pull/80))
- **Reports name the window that was checked.** A credential impact report describes the exact
  workflow interval that was checked and links to its GitHub Actions run. Components with a missing
  or duplicate display label get distinct names. Existing v1 reports stay readable, and a refresh
  that only adds evidence stays quiet. ([#82](https://github.com/gateweavehq/guard/pull/82))
- **Compiled impact reports can be accepted.** With an explicit one-to-one deployment mapping, Guard
  can read the compiled v2 report file from the already authenticated repository instead of the
  legacy one, which stays the default. Its source revision advances the existing incident history,
  and an older observation cannot replace a newer report.
  ([#83](https://github.com/gateweavehq/guard/pull/83))
- **Connection health through MCP.** A read-only `list_connections` tool returns each connection's
  id, name, kind, target, last scan time and outcome, next scan time, and Cloudflare traffic-read
  outcome, so an assistant can tell whether a connection's scans or traffic reads are broken. It
  never includes tokens, token hints or sealed values.
  ([#88](https://github.com/gateweavehq/guard/pull/88))
- **Key-only remediation guidance is explained.** Cloudflare sometimes answers a Security Insight
  with a dashboard translation key where prose belongs. Guard used to drop it; it now keeps the key,
  shows it as secondary evidence, and adds one generic explanation labelled as Guard's own guidance.
  The Findings page labels guidance as Cloudflare's or Guard's, MCP answers carry
  `remediationSource` and `remediationKey`, and a later scan that returns real Cloudflare text
  replaces the fallback. ([#89](https://github.com/gateweavehq/guard/pull/89))

### Changed

- **Static assets are cached as immutable.** Guard's fingerprinted files under `/assets/` are now
  served with `Cache-Control: public, max-age=31556952, immutable`, so a browser keeps them for a
  year instead of revalidating them on each visit. Pages, icons, manifests and other unversioned
  files are not covered by this rule. ([#90](https://github.com/gateweavehq/guard/pull/90))
- **The dependency audit policy runs in CI and fails closed.** A critical advisory always fails the
  check, and a high advisory passes only while it matches a reviewed entry in a checked-in policy
  file, which starts empty. Output that is not JSON, an advisory with an unknown severity,
  or advisory counts that disagree with the report's totals fail the check instead of passing it. ([#87](https://github.com/gateweavehq/guard/pull/87))
- **Better Auth is updated to 1.7.29,** together with other dependency updates, among them TanStack
  Start, Vite, Wrangler, Vitest and Playwright.
  ([#84](https://github.com/gateweavehq/guard/pull/84),
  [#85](https://github.com/gateweavehq/guard/pull/85))
- The README gains local setup steps and a table of scripts, and the core browser tests reuse one
  seeded fixture. ([#86](https://github.com/gateweavehq/guard/pull/86),
  [#79](https://github.com/gateweavehq/guard/pull/79))

### If you run your own

- **Three migrations apply automatically at deploy.** `0014` adds three tables for the credential
  incident impact feed and **rebuilds the `finding` table** to widen its source check: every column
  is copied and no finding is lost. `0015` adds columns and an index to the impact revision table.
  `0016` adds a nullable `remediation_key` column to `finding`; the previous version runs fine on
  it. Nothing else is needed.
- **Incident impact updates stay off until you opt in.** After the deploy, a pilot binding and an
  owner or admin's opt-in are required before anything is sent.
- **No new or renamed variable, secret or binding.** Deploy as usual, with `pnpm install` first so
  the new dependency versions are installed.

## [0.7.0] - 2026-12-04

The findings list now pages past the first 500 rows, findings can carry Cloudflare's remediation
guidance, and the MCP server offers ready security prompts as starting points. This release also
tightens the account links Guard emails. It has two migrations: one additive, and one that ends
outstanding password reset links — anyone holding one asks for a fresh link after updating.

### Added

- **The findings list pages.** It stopped at the first 500 rows, so later findings could not be
  dismissed or filed from the interface. Previous and next links move through the list in its
  stable order and preserve the active filters; changing a filter returns to the first page, and
  the range shown reflects the page rather than implying only its length exists.
  ([#65](https://github.com/gateweavehq/guard/pull/65))
- **Findings carry Cloudflare's remediation guidance.** Where Cloudflare offers guidance for a
  finding, Guard stores it as bounded finding text and shows it in the findings page and in
  read-only MCP answers. Existing findings are preserved by the migration below.
  ([#55](https://github.com/gateweavehq/guard/pull/55))
- **Ready security prompts in MCP.** The server now offers starting points for finding triage,
  traffic investigation and single-finding review. The prompts use only the existing read-only
  tools, carry no workspace data, and keep Guard's trust and role boundaries explicit.
  ([#57](https://github.com/gateweavehq/guard/pull/57))
- **A quickstart for a first deployment.**
  [docs/quickstart.md](https://github.com/gateweavehq/guard/blob/main/docs/quickstart.md) walks a
  self-hoster from a fresh checkout to a connected Cloudflare account: resource names, recovering
  an existing key, and what the first scan shows.
  ([#48](https://github.com/gateweavehq/guard/pull/48))

### Fixed

- **One failed scan no longer stops the hour.** A failed claim or scan for one connection is now
  isolated: the hour's remaining scans, reports and alerts still run.
  ([#64](https://github.com/gateweavehq/guard/pull/64))
- **Managed WAF plan defaults are no longer misread.** A zone without an explicit managed-rules
  deployment can still be covered by Cloudflare's plan default; Guard no longer reports such a
  zone as unprotected, while explicit deployments, disabled rules and unreadable evidence keep
  their distinct meanings. ([#73](https://github.com/gateweavehq/guard/pull/73))
- **Incomplete traffic comparisons are qualified.** The traffic investigation prompt no longer
  treats unread days or a missing percentage as a clean week-over-week comparison; it reads the
  coverage fields and daily states before judging movement.
  ([#74](https://github.com/gateweavehq/guard/pull/74))
- **Requests are refused when the session cannot be read,** rather than treated as signed out.
  ([#53](https://github.com/gateweavehq/guard/pull/53))
- **Account links are read in the browser and cleaned up there.** Guard reads new password
  reset and invitation links in the browser, then clears the sensitive link values from the
  address bar. The server stores hashed reset identifiers. Reset links issued before this update
  expire. Existing invitations remain usable until they expire. A reset submission is tied to the
  link the browser shows, and invitation handoffs are kept apart.
  ([#58](https://github.com/gateweavehq/guard/pull/58),
  [#59](https://github.com/gateweavehq/guard/pull/59),
  [#68](https://github.com/gateweavehq/guard/pull/68),
  [#69](https://github.com/gateweavehq/guard/pull/69),
  [#71](https://github.com/gateweavehq/guard/pull/71))
- **The `ws` security advisory is patched** by moving the affected transitive dependencies to
  8.23.0 ([c2a0815](https://github.com/gateweavehq/guard/commit/c2a0815)).

### Changed

- **Runtime and development dependencies moved,** including a coordinated Better Auth update and
  pinned build tooling ([#51](https://github.com/gateweavehq/guard/pull/51)), and the transitive
  `cross-spawn` resolution refreshed within 7.x
  ([#72](https://github.com/gateweavehq/guard/pull/72)). Read their release notes if you run your
  own copy; neither change adds or renames a binding, a variable or a secret.

### If you run your own

- **Two migrations apply automatically at deploy.** The first adds a nullable column for
  remediation text and preserves every existing finding. The second ends outstanding password
  reset links: links asked for before reset identifiers were hashed cannot be carried over, so
  anyone in the middle of a reset asks for a fresh link after you update. Nothing else is needed.
- **No new or renamed variable, secret or binding.** Deploy as usual, with `pnpm install` first
  so the new dependency versions are installed.
- The secrets preflight in Gateweave's own deploy workflow
  ([#70](https://github.com/gateweavehq/guard/pull/70)) and the commit scanning in its CI
  ([#76](https://github.com/gateweavehq/guard/pull/76)) change only those workflows; a self-hosted
  copy needs nothing for them.

## [0.6.2] - 2026-11-27

Guard now has an MCP reference page, and its runtime dependencies moved to newer patch and minor
versions. There is no migration in this release.

### Added

- **An MCP reference page.**
  [docs/mcp.md](https://github.com/gateweavehq/guard/blob/main/docs/mcp.md) covers the server at
  `/mcp`: its address, how an assistant signs in, how to set up a client, and a table of the tools,
  which a test checks against the server so the two cannot drift apart.
  ([#47](https://github.com/gateweavehq/guard/pull/47))

### Changed

- **Runtime dependencies moved.** These are the packages in the Worker's `dependencies` that
  changed, and the ones to read the release notes of if you run your own copy
  ([#45](https://github.com/gateweavehq/guard/pull/45)):
  - `better-auth`, `@better-auth/core`, `@better-auth/drizzle-adapter`, `@better-auth/mcp` and
    `@better-auth/oauth-provider`: 1.7.25 to 1.7.27. The `better-call` package they bring moved
    from 1.4.5 to 1.4.6.
  - `@tanstack/react-start`: 1.169.5 to 1.169.7
  - `jose`: 6.2.17 to 6.2.18
  - `lucide-react`: 1.71.0 to 1.77.0
  - `tailwind-merge`: 3.7.0 to 3.7.1

  The change touches no migration, and the generated Better Auth schema is the same.
- **Development tooling moved too,** which affects building and testing but not what runs: Wrangler
  4.160.0 to 4.166.0, Vite 8.3.7 to 8.3.8, Vitest 5.1.0 to 5.1.1, `@cloudflare/vite-plugin`
  1.68.0 to 1.70.1, Biome 2.6.6 to 2.6.8, and the TanStack devtools packages
  (`@tanstack/devtools-vite` 0.8.6 to 0.8.7, `@tanstack/react-devtools` 0.10.14 to 0.10.15,
  `@tanstack/react-router-devtools` 1.167.3 to 1.167.4).
- **The Track guide recommends "close when cleared".** Guard's Track settings page and
  [docs/self-hosting.md](https://github.com/gateweavehq/guard/blob/main/docs/self-hosting.md) now
  say to turn it on for a pasted source key, as Connect Track does: Guard clears a finding only
  after a complete scan, and Track completes only an issue nobody has started.
  ([6345bb7](https://github.com/gateweavehq/guard/commit/6345bb7))
- **The contributing guide links the community rules.** `CONTRIBUTING.md` has a "Contributing with
  agents" section that links the [community rules](https://docs.gateweave.com/community-rules/):
  claim an issue before working on it, and the person who opens a pull request answers for it. The
  pull request template asks which agent helped, for disclosure only.
  ([#46](https://github.com/gateweavehq/guard/pull/46))

### If you run your own

- No migration, variable or secret. Deploy as usual, with `pnpm install` first so the new
  dependency versions are installed.
- The dependency updates in [#45](https://github.com/gateweavehq/guard/pull/45) change no setting
  you made. Nothing in the diff adds or renames a binding, a variable or a secret.
- [#49](https://github.com/gateweavehq/guard/pull/49) makes Gateweave's own CI read the Cloudflare
  account id from a secret instead of a variable. It changes only that workflow, so a self-hosted
  copy needs nothing for it.

## [0.6.1] - 2026-11-20

Reporting to Track no longer waits a day for what it could not send at once. There is no
migration in this release.

### Fixed

- **Unsent reports and retries go out every hour.** Guard sends Track at most 50 events a minute
  per connection, and until now sent more only after the next scan, a day later. A newly connected
  workspace with more findings, or a send Track asked to retry, waited that long. The hourly run now
  sends what is pending: up to 150 events a run across connections, oldest answer first.
  ([#41](https://github.com/gateweavehq/guard/pull/41))
- **A `503` with `Retry-After` waits that long before the retry,** as a `429` does. Track 0.45.0
  answers this way while a source is being taken back.

### If you run your own

No migration, variable or secret. Deploy as usual. The hourly run logs `reports:` with how many
connections it reported for and how many events it sent.

## [0.6.0] - 2026-11-20

Guard can now connect to Gateweave Track with one approval, instead of a source key copied by hand.
It needs Track 0.45.0 or later for that, and the paste field stays for older Tracks. This release
adds a D1 migration.

### Added

- **Connect Track.** In Guard's Track settings, an owner or admin chooses **Connect Track** beside
  a connection, then picks the workspace and team in Track and approves. Guard receives the
  source's key straight from Track, through a one-time code and its own PKCE verifier, and seals
  it. Nobody sees or copies the key. Like a pasted key, the first one switches the workspace from
  filing by hand to reporting.
  - **Interruptions:** each step survives a lost answer or a slow request. A later paste,
    removal or "Stop reporting" wins over an approval still on its way.
  - **Undo:** an approval that Guard cannot save is undone at Track, and the daily run retries
    the undo until Track's deadline. Guard never undoes a source whose key it has installed.
    ([#39](https://github.com/gateweavehq/guard/pull/39))
- **`pnpm secrets:key-id`** prints the id of a `SECRETS_KEY` piped to it, never the key itself, to
  match against the daily `secrets:` log line.

### Changed

- **Key rotation's log line names the key pair:**
  `secrets: primary=<id> previous=<id|none> resealed=… unopened=… left=… settled=…`. `settled=true`
  now needs a previous key, a run that resealed nothing and left nothing, and the pair first seen
  at least an hour before the run, so a Worker of the previous deploy can no longer write under
  the old key. Remove `SECRETS_KEY_PREVIOUS` only after such a line.

### If you run your own

- `pnpm run deploy` applies the D1 migration (`0011_track_connect`).
- **Connect Track needs Track 0.45.0 or later,** and Guard served over HTTPS. Against an older
  Track, keep pasting source keys.
- **If you are rotating `SECRETS_KEY`,** wait for a `settled=true` line from this version before
  removing the previous key: a line from an older version does not count.

## [0.5.0] - 2026-11-20

Guard can now report its findings to Gateweave Track on its own, as a Track source, instead of
someone filing each one. It needs Gateweave Track 0.44.0 or later. This release adds a D1
migration.

### Added

- **Automatic reporting to Track.** In Track, make a source for each Guard connection (product
  `guard`, Guard's address as a link origin) and paste its key beside the connection in Guard's
  Track settings. From then on, after every scan and whenever someone dismisses or restores a
  finding, Guard sends Track each finding whose state or severity changed: open, cleared or
  dismissed. Track decides what becomes an issue, by the source's lowest severity, and can assign
  it to an agent; the finding's "File in Track" becomes "Open in Track".
  - Settings show each connection's last answer from Track, in words. After seven days of Track
    not knowing a key, Guard stops sending for that connection and says so; a new key starts it
    again.
  - Saving the first source key switches the workspace from filing by hand to reporting, and
    removes its agent key and fix label. Issues already filed keep their links. "Stop reporting"
    removes every source key and lets the workspace connect again either way.
  - Guard sends at most 50 events a minute per connection, clears and dismissals first, so a
    refused open never holds them back.
  - A workspace that saves no source key keeps filing by hand as before.
    ([#37](https://github.com/gateweavehq/guard/pull/37))

### If you run your own

- `pnpm run deploy` applies the D1 migration (`0010_track_sources`).
- Reporting needs Track 0.44.0 or later. Against an older Track, every event gets a 404, and
  after seven days Guard stops sending for that connection until a new key is pasted.

## [0.4.1] - 2026-11-19

Better Auth, which runs sign-in and Guard's MCP server, is updated to 1.7.25. There is no migration
in this release.

### Changed

- **Better Auth 1.7.25** (from 1.7.20), the version Gateweave ID runs. Among its fixes: an
  assistant's token request that fails a check no longer uses up its code, and a session's
  cookies are cleared when the session is revoked.
  ([#33](https://github.com/gateweavehq/guard/pull/33))
- **A bad or expired token at `/mcp` is answered with `error="invalid_token"`**, as RFC 6750
  asks and Better Auth's own servers answer, so an assistant knows to refresh rather than start
  over. A token whose access was taken back gets the same words. A request with no token is
  answered as before.

### If you run your own

No migration, variable or secret. Deploy as usual.

## [0.4.0] - 2026-11-19

A copy made with the Deploy button can now be updated to a new release, and the sign-in page no
longer sends anyone to another site. There is no migration in this release.

### Added

- **Update a copy made with the Deploy button.** Such a copy has no shared Git history, so
  `git pull` cannot bring it to a new release. `scripts/update-copy.mjs` applies a release to it
  and keeps the copy's own Worker, D1 binding and workflow; `docs/self-hosting.md` says how.
  ([#24](https://github.com/gateweavehq/guard/pull/24))
- **The script says why it stopped.** A refused merge stops with Git's own reason, a squash left
  staged by an interrupted update tells you to reset first, and an `upstream` remote that is not
  Guard is refused before anything is fetched.
  ([#27](https://github.com/gateweavehq/guard/pull/27))

### Fixed

- **The page you return to after signing in stays on Guard.** A return path such as
  `/.//example.com/x` passed the check and then, once its dot segments were resolved, pointed to
  another site. Such a path is now refused, and an ordinary `..` that stays on Guard still works.
  ([#26](https://github.com/gateweavehq/guard/pull/26))
- **A scan that ran but could not be saved says so.** "Scan now" and an assistant's `start_scan`
  used to answer that a scan was already running. They now say the scan ran and what it found
  could not be saved. Such a connection waits an hour before its next scan, then a day if it
  fails again, instead of coming back every hour ahead of the others. Connecting an account that
  fails for another reason is no longer called a duplicate.
  ([#25](https://github.com/gateweavehq/guard/pull/25))
- **Guard has its own icon** in place of Mail's envelope, on the tab, the home screen and the
  README.

### If you run your own

- **Update.** No migration, variable or secret is needed.
- **A copy made with the Deploy button** can take this release with the commands under
  "Updating" in `docs/self-hosting.md`. They run the script from Guard's repository, so the copy
  does not need it first.

## [0.3.2] - 2026-11-16

Puts back a guard that v0.3.1 dropped by mistake. There is no migration in this release.

### Fixed

- **A server function's request from another origin is refused again.** The framework refuses
  such a request unless the browser says it comes from the app's own origin. v0.3.1 added a file
  that replaced the framework's default without listing that guard, so for a few hours it did not
  run. Guard's server functions only read, and what changes anything goes through routes with
  their own origin check, so nothing could be changed through the gap; a link on another site
  could have run a read whose answer only the person's own browser saw.
  ([#22](https://github.com/gateweavehq/guard/pull/22))

### If you run your own

- **If you run v0.3.1, update.**

## [0.3.1] - 2026-11-16

A database read that fails in passing is asked again instead of becoming an error, and a query
that fails for good no longer logs or answers with its values. There is no migration in this
release.

### Fixed

- **An error because one database read failed.** When a single read from D1 failed, a page, a
  scan step or an assistant's call was an error although asking again would have worked. A plain
  read (one `SELECT` statement) that fails with one of the errors Cloudflare documents as passing
  is now sent up to three times, a moment apart. Writes, batches and any other error are sent
  once, as before. ([#20](https://github.com/gateweavehq/guard/pull/20))
- **A failed database query no longer carries its values.** When a query failed for good, the
  error held the statement and its values. Replacing a connection's token could log the token in
  its encrypted form with its last four characters, a failed read of a session or a refresh token
  was logged with its value, and `/mcp` could answer an assistant with the database's own
  message. A failure now carries a reference only. The log has the kind of failure and the
  statement without its values under the same reference; a page shows a plain sentence with it.
  To see whether a server ever logged one, search its logs for `Failed query:`.
  ([#20](https://github.com/gateweavehq/guard/pull/20))

### If you run your own

- **Nothing to do.** If a page shows a reference, the line with the same reference in the
  Worker's logs says what failed.

## [0.3.0] - 2026-11-14

A person can see the AI assistants they allowed and take one back, effective at once.

### Added

- **Assistants you allowed.** Settings, AI assistant, lists each app the person let act as them:
  the name it gave itself, where it goes ("an app on this computer" for one on their own machine),
  when it was allowed and last used. "Take back" ends its access at once: its tokens and the
  consent go, and `/mcp` checks the consent on every call, so even an access token that hasn't
  expired is refused, and the app has to ask again. Every role sees it.
  ([#17](https://github.com/gateweavehq/guard/pull/17))

### Changed

- The daily clean-up also deletes OAuth clients that registered themselves more than a day ago and
  that nobody allowed. ([#17](https://github.com/gateweavehq/guard/pull/17))

### If you run your own

- Nothing to do: no migration and no new setting.

## [0.2.0] - 2026-11-14

Guard can now be used from an AI assistant. A person pastes Guard's `/mcp` address into Claude
Code, Claude or any assistant that speaks MCP, signs in and allows it, and the assistant can read
their findings and traffic, and do what their role lets them on the pages.

### Added

- **An MCP server at `/mcp`.** Signed in through OAuth, with no key to copy: the assistant
  registers itself, the person signs in and sees a consent page that names the app and where the
  grant goes. A token acts as the person who allowed it, in every workspace they belong to, and
  each call checks their membership. Tools: `list_workspaces`, `list_findings` (the page's
  filters, with a cursor), `get_finding`, `traffic_summary`, and for owners and admins
  `dismiss_finding` (with a reason) and `start_scan`. No answer carries a token, its hint or a
  rule's expression. Session cookies are never accepted there, and calls are rate limited per
  person and app. Settings has an "AI assistant" tab with the address and the `claude mcp add`
  line. ([#15](https://github.com/gateweavehq/guard/pull/15))

### If you run your own

- The migration `0009_mcp_oauth.sql` adds the tables of the OAuth plugins; `pnpm run deploy`
  applies it.
- `/mcp` is on only when `BETTER_AUTH_URL` is set to the address people open Guard at. See
  [docs/self-hosting.md](https://github.com/gateweavehq/guard/blob/main/docs/self-hosting.md).

## [0.1.0] - 2026-11-14

The first release of Gateweave Guard: security in one place for teams on Cloudflare. It reads a
Cloudflare account and GitHub repositories with read-only tokens, shows what is wrong, what
protects each zone and what got blocked, tells people when something new and serious appears, and
turns a finding into an issue in Gateweave Track. It never changes a setting, a rule or a file.

### Added

- **Workspaces and sign-in.** Email and password, or an OpenID Connect provider such as Gateweave
  ID; workspaces with owners, admins and members; invitations; a deployment owner who decides who
  may make an account. ([#1](https://github.com/gateweavehq/guard/pull/1))
- **Connections and findings.** A Cloudflare account connects with a read-only API token (Account
  and Zone Security Center Insights Read, Zone Analytics Read), a GitHub repository with a
  fine-grained token that reads Contents. Tokens are checked, sealed with `SECRETS_KEY` and never
  shown again. Scans run every day and on "Scan now", and list Security Insights and known
  vulnerabilities in pnpm and npm lockfiles (from OSV) as findings by severity, which close by
  themselves when a scan no longer sees them.
  ([#2](https://github.com/gateweavehq/guard/pull/2), [#4](https://github.com/gateweavehq/guard/pull/4),
  [#5](https://github.com/gateweavehq/guard/pull/5))
- **Traffic.** Daily counts of what the WAF and bot protection stopped or challenged in each zone,
  by action, rule, country and host, kept 90 days, with a finding when a zone's WAF stops far more
  than usual. Never IPs, user agents or paths.
  ([#7](https://github.com/gateweavehq/guard/pull/7))
- **Protection.** What protects each zone, in plain words: WAF managed rules, custom rules and what
  each did, rate limiting, Bot Fight Mode and Under Attack mode, with "Fix in Cloudflare" links and
  an overview across zones. Three more read permissions turn it on; a rule's expression is never
  stored. ([#9](https://github.com/gateweavehq/guard/pull/9), [#11](https://github.com/gateweavehq/guard/pull/11))
- **Alerts.** A count of new findings in the sidebar, an email for new critical and high findings
  (at most one an hour per workspace), a weekly summary on Mondays, switches in Settings and a
  one-click unsubscribe. ([#10](https://github.com/gateweavehq/guard/pull/10))
- **From a finding to work.** Connect a Gateweave Track workspace with an agent member's key, and
  "File in Track" makes one issue per finding; for a dependency with a fixed version, "Ask Agents
  for a fix" adds the label a Gateweave Agents trigger watches.
  ([#12](https://github.com/gateweavehq/guard/pull/12))

### If you run your own

- See [docs/self-hosting.md](https://github.com/gateweavehq/guard/blob/main/docs/self-hosting.md): it needs Workers Paid, a D1 database and, to
  connect anything, `SECRETS_KEY`. Keep a copy of `SECRETS_KEY` outside Cloudflare: without it, the
  tokens in the database and its backups cannot be opened.
