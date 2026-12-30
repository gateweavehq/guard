// A workspace's core rows (a connection, its protection zone, findings and traffic counts), as a
// finished scan leaves them, so the core surfaces render their real states in a browser without a
// Cloudflare account. The rows are what a scan would have written, never anything a scan reads
// back: tokens stay dummy.
//
// `server.mjs` writes them before the server starts. Written while the tests ran, by a second
// process beside the server's own, they met the server's writes in one SQLite file, and the
// write that lost was refused with SQLITE_BUSY. It runs under Node without a build, so this file
// has to stay plain enough for Node to read as it is.

/** The person whose workspace holds the rows, with an account and a verified address. */
export const CORE_PERSON = {
	name: "Core Person",
	email: "core-person@example.com",
	password: "a-long-password-for-core-surfaces",
};

/** Their workspace, of which they are the owner. */
export const CORE_WORKSPACE = { id: "e2e-core-workspace", slug: "core-surfaces", name: "Core" };

/** The statements that make the person, the workspace and its rows. */
export function coreRows(passwordHash: string, now: number): string {
	const day = new Date(now - 86400_000).toISOString().slice(0, 10);
	const dayBefore = new Date(now - 2 * 86400_000).toISOString().slice(0, 10);
	const org = CORE_WORKSPACE.id;
	const conn = "e2e-conn";
	const zone = "e2ezone";
	const sites = Array.from({ length: 11 }, (_, i) => {
		const site = `site-${String(i + 1).padStart(2, "0")}`;
		return `('e2e-${site}', '${org}', '${conn}', 'fp-${site}', 'cloudflare', 'high', 'insecure_tls', '${site}.example', 'E2E finding: TLS 1.0 still on', 'https://example.com/${site}', ${now - 86400_000}, ${now}, ${now})`;
	});
	return `
INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
VALUES ('e2e-core-person', '${CORE_PERSON.name}', '${CORE_PERSON.email}', 1, ${now}, ${now});
INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
VALUES ('e2e-core-account', 'e2e-core-person', 'credential', 'e2e-core-person', '${passwordHash}', ${now}, ${now});
INSERT INTO organization (id, name, slug, logo, created_at, metadata)
VALUES ('${org}', '${CORE_WORKSPACE.name}', '${CORE_WORKSPACE.slug}', NULL, ${now}, NULL);
INSERT INTO member (id, organization_id, user_id, role, created_at)
VALUES ('e2e-core-member', '${org}', 'e2e-core-person', 'owner', ${now});
INSERT INTO connection (id, organization_id, kind, target, name, token_sealed, token_hint, added_by, added_at, next_scan_at, last_scan_at, last_scan_outcome, traffic_outcome)
VALUES ('${conn}', '${org}', 'cloudflare', 'e2e-account', 'E2E account', 'dummy-sealed', '1234', 'e2e', ${now}, ${now + 3600_000}, ${now}, 'ok', 'ok');
INSERT INTO protection_zone (connection_id, organization_id, zone_id, name, plan, read_at, custom_state, managed_state, managed_rulesets, rate_limit_state, rate_limit_total, rate_limit_enabled, bot_state, bot_fight_mode, security_level_state, security_level)
VALUES ('${conn}', '${org}', '${zone}', 'example-e2e.com', 'free', ${now}, 'ok', 'ok', '[{"id":"rs1","name":"Managed","enabled":true}]', 'ok', 3, 2, 'ok', 1, 'ok', 'medium');
INSERT INTO finding (id, organization_id, connection_id, fingerprint, source, severity, kind, subject, title, url, first_seen_at, last_seen_at, raised_at)
VALUES
  ${sites.join(",\n  ")},
  ('e2e-f1', '${org}', '${conn}', 'fp1', 'cloudflare', 'high', 'insecure_tls', 'example-e2e.com', 'E2E finding: TLS 1.0 still on', 'https://example.com/1', ${now}, ${now}, ${now}),
  ('e2e-f2', '${org}', '${conn}', 'fp2', 'cloudflare', 'low', 'slow_tls', 'example-e2e.com', 'E2E finding: minor cipher note', 'https://example.com/2', ${now}, ${now}, ${now});
INSERT INTO traffic_zone (connection_id, organization_id, zone_id, name, plan, first_day, last_day, seen_at)
VALUES ('${conn}', '${org}', '${zone}', 'example-e2e.com', 'free', '${dayBefore}', '${day}', ${now});
INSERT INTO traffic_count (connection_id, organization_id, zone_id, day, dimension, key, action, source, count) VALUES
  ('${conn}', '${org}', '${zone}', '${day}', 'action', 'block', 'block', 'waf', 42),
  ('${conn}', '${org}', '${zone}', '${day}', 'action', 'challenge', 'challenge', 'botfightmode', 7),
  ('${conn}', '${org}', '${zone}', '${day}', 'host', 'example-e2e.com', 'block', '', 42),
  ('${conn}', '${org}', '${zone}', '${dayBefore}', 'action', 'block', 'block', 'waf', 30);
`;
}
