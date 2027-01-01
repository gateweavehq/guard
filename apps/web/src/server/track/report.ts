import { and, eq, exists, isNull, lte, ne, or, type SQL, sql } from "drizzle-orm";
import { type Database, schema } from "../db";
import { isSealer, sealerFor } from "../secrets";
import type { SecretsKeySettings } from "../secrets-key";
import { sourceKeyPlace } from "./key";
import { eventBody, postEvent, type SignalState } from "./source-event";

const { trackSource: source, trackIntegration, organization, connection, finding } = schema;
const state = sql<SignalState>`CASE WHEN ${finding.dismissedAt} IS NOT NULL THEN 'dismissed'
	WHEN ${finding.resolvedAt} IS NOT NULL THEN 'cleared' ELSE 'open' END`;
/**
 * Track allows 60 calls a minute, counted when they arrive. Guard counts when it sends, so it
 * keeps a margin for the time a call takes.
 */
const CALLS_PER_MINUTE = 50;
const CONNECTIONS_PER_RUN = 20;
// D1 allows 1,000 queries per invocation, shared with the scans that run before the drain.
const EVENTS_PER_RUN = 150;
/** How long a connection waits after Track says it doesn't know the key. */
const AFTER_UNKNOWN_KEY = 3_600_000;

// Of the resolved rows that share one signal key only the last one reports the clear: the rows
// before it handed the key on when their lockfile went away, so their own clear never happened in
// Track — the signal only moved. Without this a fix after a lockfile change closes the issue twice.
// An unresolved holder still suppresses every donor, as before: a move is not a clear. A repository
// that moves back reopens the first row instead of adding one, so its donor is never the last.
const superseded = sql`(
	${finding.resolvedAt} IS NULL OR NOT EXISTS (
		SELECT 1 FROM finding AS replacement
		WHERE replacement.connection_id = ${finding.connectionId}
			AND replacement.id <> ${finding.id}
			AND coalesce(replacement.source_key, replacement.fingerprint) =
				coalesce(${finding.sourceKey}, ${finding.fingerprint})
			AND (replacement.resolved_at IS NULL
				OR replacement.resolved_at > ${finding.resolvedAt}
				OR (replacement.resolved_at = ${finding.resolvedAt} AND replacement.id > ${finding.id}))
	)
)`;

const pendingFinding = and(
	// Credential impact reviews already belong to a canonical Track incident.
	ne(finding.source, "credential-incident"),
	isNull(finding.trackState),
	superseded,
	sql`(${finding.sourceUnconfirmed} = 1 OR (
		(${finding.sourceState} IS NOT NULL OR ${state} = 'open')
		AND (${finding.sourceState} IS NOT ${state} OR ${finding.sourceSeverity} IS NOT ${finding.severity})
		AND ${finding.sourceRejected} IS NOT (${state} || '/' || ${finding.severity})
	))`,
);

function readySource(now: number): SQL | undefined {
	return and(
		eq(source.stopped, 0),
		or(isNull(source.retryAt), lte(source.retryAt, now)),
		or(isNull(source.leaseUntil), lte(source.leaseUntil, now)),
	);
}

function nextFinding(db: Database, id: string) {
	return (
		db
			.select()
			.from(finding)
			.where(and(eq(finding.connectionId, id), pendingFinding))
			// A clear or a dismissal goes first: it never adds to Track's limits and may free one, so an
			// open Track refuses cannot hold it back. A send that failed before goes after the rest, so
			// one event Track keeps failing cannot hold back the others.
			.orderBy(
				sql`${state} = 'open'`,
				sql`${finding.sourceUnconfirmed} = 1 AND ${finding.sourceAttemptAt} IS NOT NULL`,
				sql`CASE ${finding.severity} WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'moderate' THEN 2 WHEN 'low' THEN 3 ELSE 4 END`,
				finding.id,
			)
			.limit(1)
			.get()
	);
}

/** A lease serializes overlapping callers as they drain current observations. */
export async function reportFindings(
	db: Database,
	settings: SecretsKeySettings,
	id: string,
	observedAt: number,
	maxEvents = CALLS_PER_MINUTE,
	onSend?: () => void,
): Promise<number> {
	const owner = crypto.randomUUID();
	const now = Date.now();
	const mine = and(eq(source.connectionId, id), eq(source.lease, owner));
	const claim = await db
		.update(source)
		.set({ lease: owner, leaseUntil: now + 60_000 })
		.where(and(eq(source.connectionId, id), readySource(now)))
		.returning()
		.get();
	if (!claim) return 0;
	let sent = 0;
	try {
		const target = await db
			.select({ id: organization.id, slug: organization.slug, address: trackIntegration.address })
			.from(connection)
			.innerJoin(organization, eq(organization.id, connection.organizationId))
			.innerJoin(trackIntegration, eq(trackIntegration.organizationId, organization.id))
			.where(eq(connection.id, id))
			.get();
		if (!target) return 0;
		const sealer = await sealerFor(settings, target.id);
		let key: string;
		try {
			if (!isSealer(sealer)) throw new Error();
			key = await sealer.open(sourceKeyPlace(id), claim.keySealed);
		} catch {
			await db.update(source).set({ lastAnswer: "unreadable", answeredAt: Date.now() }).where(mine);
			return 0;
		}
		let calls = claim.calls;
		for (let attempts = 0; attempts < maxEvents; attempts++) {
			const row = await nextFinding(db, id);
			if (!row) break;
			const time = Date.now();
			calls = calls.filter((at) => at > time - 60_000);
			if (calls.length >= CALLS_PER_MINUTE) break;
			const current = row.dismissedAt ? "dismissed" : row.resolvedAt ? "cleared" : "open";
			const sentAt = Math.max(
				observedAt,
				row.sourceChangedAt ?? 0,
				row.lastSeenAt.getTime(),
				row.resolvedAt?.getTime() ?? 0,
				(row.sourceAttemptAt ?? 0) + 1,
			);
			const body = eventBody(
				{ ...row, fingerprint: row.sourceKey ?? row.fingerprint },
				current,
				sentAt,
				`${claim.guardOrigin}/${encodeURIComponent(target.slug)}/findings#finding-${row.id}`,
			);
			const owns = sql`EXISTS (SELECT 1 FROM ${source} WHERE ${mine})`;
			const sameFinding = and(eq(finding.id, row.id), owns);
			if (body !== null) calls.push(time);
			// Persist uncertainty before the fetch. A lost isolate can leave no other acknowledgement.
			const [reservation] = await db.batch([
				db
					.update(source)
					.set({ calls, leaseUntil: time + 60_000 })
					.where(mine),
				db
					.update(finding)
					.set({ sourceUnconfirmed: 1, sourceAttemptAt: sentAt })
					.where(sameFinding),
			]);
			if (!reservation.meta.changes) break;
			const reply =
				body === null
					? { status: "too_large" as const }
					: await postEvent(target.address, key, body);
			if (body !== null) {
				sent++;
				onSend?.();
			}
			const answeredAt = Date.now();
			const note: Partial<typeof source.$inferInsert> = { lastAnswer: reply.status, answeredAt };
			let receipt: Partial<typeof finding.$inferInsert>;
			if (reply.status === "200" || reply.status === "foreign_link") {
				note.firstMissingAt = null;
				claim.firstMissingAt = null;
				receipt = {
					sourceState: current,
					sourceSeverity: row.severity,
					sourceRejected: null,
					sourceUnconfirmed: 0,
					// No issue in an answer doesn't mean the one Guard links to is gone: a signal Track
					// starts afresh, after a new key or once it expired, answers none for a clear.
					...(reply.issue && { trackIssueKey: reply.issue.key, trackIssueUrl: reply.issue.url }),
				};
			} else if (reply.status === "400" || reply.status === "too_large") {
				if (reply.status === "400") {
					// Track read the key, so it knows it: an earlier run of 404s has ended.
					note.firstMissingAt = null;
					claim.firstMissingAt = null;
					console.warn("Track refused finding", row.id);
				} else console.warn("Finding too large to send to Track", row.id);
				receipt = {
					sourceRejected: `${current}/${row.severity}`,
					sourceUnconfirmed: 0,
				};
			} else {
				if ("delay" in reply && reply.delay) note.retryAt = answeredAt + reply.delay;
				if (reply.status === "404") {
					note.firstMissingAt = claim.firstMissingAt ?? answeredAt;
					note.stopped = Number(answeredAt - note.firstMissingAt >= 7 * 86_400_000);
					// Each unknown key counts against Track's limit for Guard's address, which other
					// workspaces share, so wait before asking again.
					note.retryAt = answeredAt + AFTER_UNKNOWN_KEY;
				}
				await db.update(source).set(note).where(mine);
				break;
			}
			await db.batch([
				db.update(finding).set(receipt).where(sameFinding),
				db.update(source).set(note).where(mine),
			]);
		}
	} finally {
		await db.update(source).set({ lease: null, leaseUntil: null }).where(mine);
	}
	return sent;
}

export async function reportDue(db: Database, settings: SecretsKeySettings) {
	const pending = db
		.select({ id: finding.id })
		.from(finding)
		.where(and(eq(finding.connectionId, source.connectionId), pendingFinding));
	const due = await db
		.select({ id: source.connectionId })
		.from(source)
		.where(and(readySource(Date.now()), exists(pending)))
		.orderBy(source.answeredAt, source.connectionId)
		.limit(CONNECTIONS_PER_RUN);
	let connections = 0;
	let sent = 0;
	// Reports that threw: our side (D1, a key that won't open). Track refusing one is stored and shown.
	let failed = 0;
	for (const { id } of due) {
		const remaining = EVENTS_PER_RUN - sent;
		if (remaining <= 0) break;
		connections++;
		try {
			// Count sends even if recording a receipt or releasing the lease later fails.
			await reportFindings(db, settings, id, 0, Math.min(CALLS_PER_MINUTE, remaining), () => {
				sent++;
			});
		} catch {
			// One failed report cannot hold back another connection, and still fails the job (AGT-420).
			failed++;
		}
	}
	return { connections, sent, failed };
}

/** A delivery failure cannot undo a recorded scan or a person's dismissal. */
export async function reportAfterChange(...args: Parameters<typeof reportFindings>) {
	try {
		await reportFindings(...args);
	} catch {
		console.error("Track delivery could not be recorded");
	}
}
