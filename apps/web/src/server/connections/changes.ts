/**
 * What changed in a connected Cloudflare account (docs/architecture.md, "Changes"). Each scan reads
 * the audit log from where the last one stopped. The changes worth a look are stored one row each;
 * every change is counted by product and day. Who made a change is never stored.
 */
import {
	type AccountChange,
	type FetchOptions,
	listAccountChanges,
	UpstreamError,
	type UpstreamFailure,
	utcDay,
} from "@gateweave/guard-scan";
import type { AccountChangesView, ChangeKind } from "../../lib/connection-schemas";
import type { Database } from "../db";

/** Rows and counts are kept this long. */
export const CHANGES_KEPT_MS = 90 * 24 * 60 * 60 * 1000;
/** How far back an account's first read goes. */
export const FIRST_READ_MS = 30 * 24 * 60 * 60 * 1000;
/** Read again before where the last read stopped, for entries Cloudflare logs late. */
export const OVERLAP_MS = 60 * 60 * 1000;

/**
 * Which of the listed kinds a change is; null for the ones that are only counted. Cloudflare does
 * not publish its product and type names as a list, so they are matched by the words in them.
 */
export function changeKind(change: AccountChange): ChangeKind | null {
	const words = `${change.product} ${change.resourceType}`.toLowerCase().replace(/[-_.]/g, " ");
	const made = change.action !== "delete";
	const tlsSetting = /\b(ssl|tls)\b|min tls version/.test(
		`${words} ${(change.resourceId ?? "").toLowerCase().replace(/_/g, " ")}`,
	);
	if (change.weakTls && made && tlsSetting) return "tls_weakened";
	if (/api ?tokens?\b|^(user |account )?tokens?\b/.test(words)) {
		return made ? "token_changed" : null;
	}
	if (/\bmembers?\b/.test(words)) return made ? "member_changed" : null;
	if (/\bdns\b/.test(words) && /\brecords?\b/.test(words)) {
		return change.action === "update" && change.unproxied ? "dns_unproxied" : null;
	}
	if (/\baccess\b/.test(words) && /\b(app|apps|applications?|policy|policies)\b/.test(words)) {
		return change.action === "delete" ? "access_removed" : null;
	}
	if (/\b(waf|firewall|rulesets?)\b|\brules?\b.*\b(custom|rate limit)/.test(words)) {
		return change.action === "delete" || change.disabled ? "rule_removed" : null;
	}
	return null;
}

export interface ChangesRead {
	/**
	 * `ok`, or why the log was not read. `forbidden` means the optional permission is missing,
	 * `unrecorded` that what was read could not be stored.
	 */
	outcome: "ok" | "unrecorded" | UpstreamFailure;
	/** There is more to read: the next run comes within the hour. */
	behind: boolean;
	/** To run in one batch, so that the counts and where the next read starts move together. */
	statements: D1PreparedStatement[];
}

interface ConnectionRef {
	id: string;
	organization_id: string;
	target: string;
}

const PER_STATEMENT = 200;
const chunks = <T>(items: readonly T[]): T[][] =>
	Array.from({ length: Math.ceil(items.length / PER_STATEMENT) }, (_, n) =>
		items.slice(n * PER_STATEMENT, (n + 1) * PER_STATEMENT),
	);

/** Reads what changed since the last scan. Never fails the scan. */
export async function readConnectionChanges(
	db: Database,
	connection: ConnectionRef,
	token: string,
	options: FetchOptions,
	now: number,
): Promise<ChangesRead> {
	const state = await db.$client
		.prepare(
			"SELECT changes_read_until, changes_read_ids, changes_behind FROM connection WHERE id = ?1",
		)
		.bind(connection.id)
		.first<{
			changes_read_until: number | null;
			changes_read_ids: string | null;
			changes_behind: number;
		}>();
	const until = state?.changes_read_until ?? null;
	// No overlap while behind: it would read the same pages again instead of the rest.
	const since =
		until === null ? now - FIRST_READ_MS : until - (state?.changes_behind ? 0 : OVERLAP_MS);
	let read: Awaited<ReturnType<typeof listAccountChanges>>;
	try {
		read = await listAccountChanges(
			{ accountId: connection.target, token },
			{ since: Math.max(since, now - CHANGES_KEPT_MS), before: now },
			options,
		);
	} catch (error) {
		if (!(error instanceof UpstreamError)) {
			console.error(`scan: changes ${error instanceof Error ? error.name : "failure"}`);
		}
		const outcome = error instanceof UpstreamError ? error.failure : "invalid_response";
		if (outcome === "invalid_response") {
			console.error(`scan: changes ${outcome} connection ${connection.id}`);
		}
		return {
			outcome,
			behind: state?.changes_behind === 1,
			statements: [
				db.$client
					.prepare("UPDATE connection SET changes_outcome = ?1 WHERE id = ?2")
					.bind(outcome, connection.id),
			],
		};
	}

	const oldest = now - CHANGES_KEPT_MS;
	const changes = read.changes.filter((change) => change.time >= oldest);
	const rows = changes.flatMap((change) => {
		const kind = changeKind(change);
		if (!kind) return [];
		const { id: entryId, unproxied: _, disabled: __, weakTls: ___, ...kept } = change;
		return [{ ...kept, id: crypto.randomUUID(), entryId, kind }];
	});

	// An entry read before is not counted again: those older than where the last read stopped, and
	// those at that very moment that it already had.
	const atUntil = new Set<string>(JSON.parse(state?.changes_read_ids ?? "[]"));
	const counts = new Map<string, { product: string; day: string; count: number }>();
	const counted = new Set<string>();
	let newest = until ?? since;
	for (const change of changes) {
		if (counted.has(change.id)) continue;
		counted.add(change.id);
		newest = Math.max(newest, change.time);
		if (
			until !== null &&
			(change.time < until || (change.time === until && atUntil.has(change.id)))
		) {
			continue;
		}
		const day = utcDay(change.time);
		const key = `${change.product} ${day}`;
		const at = counts.get(key) ?? { product: change.product, day, count: 0 };
		at.count++;
		counts.set(key, at);
	}
	const newestIds = [
		...(newest === until ? atUntil : []),
		...changes.filter((change) => change.time === newest).map((change) => change.id),
	];

	const insert = db.$client.prepare(
		`INSERT INTO account_change (id, organization_id, connection_id, entry_id, kind, action, product,
			resource_type, resource_id, zone_id, actor_type, actor_context, token_id, happened_at)
		SELECT json_extract(value, '$.id'), ?1, ?2, json_extract(value, '$.entryId'),
			json_extract(value, '$.kind'), json_extract(value, '$.action'), json_extract(value, '$.product'),
			json_extract(value, '$.resourceType'), json_extract(value, '$.resourceId'),
			json_extract(value, '$.zoneId'), json_extract(value, '$.actorType'),
			json_extract(value, '$.actorContext'), json_extract(value, '$.tokenId'), json_extract(value, '$.time')
		FROM json_each(?3) WHERE true
		ON CONFLICT (connection_id, entry_id) DO NOTHING`,
	);
	const count = db.$client.prepare(
		`INSERT INTO account_change_count (connection_id, organization_id, product, day, count)
		SELECT ?1, ?2, json_extract(value, '$.product'), json_extract(value, '$.day'), json_extract(value, '$.count')
		FROM json_each(?3) WHERE true
		ON CONFLICT (connection_id, product, day) DO UPDATE SET count = count + excluded.count`,
	);
	return {
		outcome: "ok",
		behind: read.behind,
		statements: [
			...chunks(rows).map((chunk) =>
				insert.bind(connection.organization_id, connection.id, JSON.stringify(chunk)),
			),
			...chunks([...counts.values()]).map((chunk) =>
				count.bind(connection.id, connection.organization_id, JSON.stringify(chunk)),
			),
			db.$client
				.prepare(
					// `now` is when this scan claimed the connection. Once the claim is another's, or
					// none, this fails and the batch with it: the counts are added once.
					`UPDATE connection SET changes_outcome = 'ok',
						changes_behind = json_extract(CASE WHEN scan_started_at = ?5 THEN json_array(?1)
							ELSE 'claim lost' END, '$[0]'),
						changes_read_until = ?2, changes_read_ids = ?3,
						changes_alert_after = COALESCE(changes_alert_after, ?5) WHERE id = ?4`,
				)
				.bind(
					read.behind ? 1 : 0,
					newest,
					JSON.stringify([...new Set(newestIds)]),
					connection.id,
					now,
				),
		],
	};
}

/** The listed changes shown per connection, the newest of the 90 days kept. */
export const LISTED_CHANGES = 50;

/** What the connections page shows of each Cloudflare account's changes, by connection id. */
export async function changesOf(
	db: Database,
	workspaceId: string,
	now = Date.now(),
): Promise<Map<string, AccountChangesView>> {
	const oldest = now - CHANGES_KEPT_MS;
	const [connections, rows, counts] = await db.$client.batch([
		db.$client
			.prepare(
				`SELECT id, target, changes_outcome, changes_behind, changes_alert_after FROM connection
				WHERE organization_id = ?1 AND kind = 'cloudflare'`,
			)
			.bind(workspaceId),
		db.$client
			.prepare(
				`SELECT * FROM (
					SELECT connection_id, id, kind, action, product, resource_type, resource_id, actor_context,
						happened_at, row_number() OVER (PARTITION BY connection_id ORDER BY happened_at DESC, id) AS place
					FROM account_change WHERE organization_id = ?1 AND happened_at >= ?2
				) WHERE place <= ?3 ORDER BY connection_id, place`,
			)
			.bind(workspaceId, oldest, LISTED_CHANGES),
		db.$client
			.prepare(
				`SELECT connection_id, product, SUM(count) AS count FROM account_change_count
				WHERE organization_id = ?1 AND day >= ?2 GROUP BY connection_id, product
				ORDER BY connection_id, count DESC, product`,
			)
			.bind(workspaceId, utcDay(oldest)),
	]);
	const listed = (rows?.results ?? []) as {
		connection_id: string;
		id: string;
		kind: ChangeKind;
		action: AccountChange["action"];
		product: string;
		resource_type: string;
		resource_id: string | null;
		actor_context: string | null;
		happened_at: number;
	}[];
	const counted = (counts?.results ?? []) as {
		connection_id: string;
		product: string;
		count: number;
	}[];
	return new Map(
		(
			(connections?.results ?? []) as {
				id: string;
				target: string;
				changes_outcome: string | null;
				changes_behind: number;
				changes_alert_after: number | null;
			}[]
		).map((connection) => [
			connection.id,
			{
				outcome: connection.changes_outcome,
				behind: connection.changes_behind === 1,
				// The first read is when alerting began, and it went `FIRST_READ_MS` back from there.
				readFrom:
					connection.changes_alert_after === null
						? null
						: Math.max(oldest, connection.changes_alert_after - FIRST_READ_MS),
				logUrl: `https://dash.cloudflare.com/${connection.target}/audit-log`,
				changes: listed
					.filter((row) => row.connection_id === connection.id)
					.map((row) => ({
						id: row.id,
						kind: row.kind,
						action: row.action,
						product: row.product,
						resourceType: row.resource_type,
						resourceId: row.resource_id,
						context: row.actor_context,
						at: row.happened_at,
					})),
				products: counted
					.filter((row) => row.connection_id === connection.id)
					.map(({ product, count }) => ({ product, count })),
			},
		]),
	);
}
