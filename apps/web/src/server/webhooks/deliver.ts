import type { Database } from "../db";
import { ALERT_SEVERITIES } from "../notifications/rules";
import { isSealer, sealerFor } from "../secrets";
import type { SecretsKeySettings } from "../secrets-key";
import { refusedAddress } from "./address";
import { post } from "./send";

const HOUR = 60 * 60 * 1000;

/** A call that did not arrive is tried again for this long. */
export const GIVE_UP_AFTER_MS = 24 * HOUR;
/** The first pause before trying again; each one after it is twice the one before. */
const FIRST_PAUSE_MS = HOUR;
/** The hourly run comes a little early or late: what is due within this long is due. */
const DUE_SOON_MS = 10 * 60 * 1000;
/** A claimed call is another run's to leave alone for this long. */
const CLAIM_MS = 15 * 60 * 1000;
/** Finished calls are kept this long, for the settings page. */
const KEPT_MS = 7 * 24 * HOUR;
/** The most findings one call names. The rest go in the next. */
export const FINDINGS_PER_CALL = 100;
const CALLS_PER_RUN = 100;
const AT_ONCE = 10;
/** A call that could not be sent waits at most this long between tries, and this long in all. */
const UNSENT_PAUSE_MS = 24 * HOUR;
const UNSENT_KEPT_MS = KEPT_MS;

export const secretPlace = (workspaceId: string) => `webhook:${workspaceId}`;

export interface DeliverDeps {
	db: Database;
	settings: SecretsKeySettings;
	/** The app's public origin, for the page's address. Undefined when the deployment has not set one. */
	origin: string | undefined;
}

/** Open, serious, not yet in a call, and raised since the address was added. */
const UNTOLD = `organization_id = ?1 AND source <> 'credential-incident' AND resolved_at IS NULL
	AND dismissed_at IS NULL AND severity IN (${ALERT_SEVERITIES.map((one) => `'${one}'`).join(", ")})
	AND (hooked_at IS NULL OR hooked_at < raised_at)
	AND raised_at > (SELECT created_at FROM finding_webhook WHERE organization_id = ?1)`;
const NEXT = `FROM finding WHERE ${UNTOLD} ORDER BY raised_at, id LIMIT ${FINDINGS_PER_CALL}`;

/**
 * Writes a call for each workspace with an address and untold findings. The call and the mark on
 * its findings are one batch, so a finding goes into one call only, however many runs overlap.
 */
async function queue(db: Database, now: number): Promise<number> {
	const { results } = await db.$client
		.prepare("SELECT organization_id FROM finding_webhook ORDER BY organization_id")
		.all<{ organization_id: string }>();
	let failed = 0;
	for (const { organization_id: id } of results) {
		// One workspace's failure stops no other's calls.
		try {
			await queueOne(db, id, now);
		} catch {
			failed++;
			console.error("webhook: a call could not be written");
		}
	}
	return failed;
}

async function queueOne(db: Database, id: string, now: number): Promise<void> {
	await db.$client.batch([
		db.$client
			.prepare(
				`INSERT INTO webhook_delivery
						(id, organization_id, findings, status, attempts, next_attempt_at, created_at, updated_at)
					SELECT ?2, ?1, json_group_array(json_object('id', id, 'kind', kind, 'severity', severity,
						'title', title, 'subject', subject)), 'pending', 0, ?3, ?3, ?3
					FROM (SELECT id, kind, severity, title, subject ${NEXT}) HAVING COUNT(*) > 0`,
			)
			.bind(id, crypto.randomUUID(), now),
		db.$client
			.prepare(`UPDATE finding SET hooked_at = ?2 WHERE id IN (SELECT id ${NEXT})`)
			.bind(id, now),
	]);
}

interface Claimed {
	organization_id: string;
	findings: string;
	attempts: number;
	created_at: number;
}

/** `unsent`: our side could not send it. */
async function attempt(
	deps: DeliverDeps,
	id: string,
	now: number,
): Promise<boolean | "unsent" | undefined> {
	const { db } = deps;
	const claimed = await db.$client
		.prepare(
			`UPDATE webhook_delivery SET next_attempt_at = ?2, attempts = attempts + 1
			WHERE id = ?1 AND status = 'pending' AND next_attempt_at <= ?3
			RETURNING organization_id, findings, attempts, created_at`,
		)
		.bind(id, now + CLAIM_MS, now + DUE_SOON_MS)
		.first<Claimed>();
	if (!claimed) return undefined;
	const target = await db.$client
		.prepare(
			`SELECT w.url, w.secret_sealed, o.slug FROM finding_webhook w
			JOIN organization o ON o.id = w.organization_id WHERE w.organization_id = ?1`,
		)
		.bind(claimed.organization_id)
		.first<{ url: string; secret_sealed: string; slug: string }>();
	if (!target) return undefined;
	// A call can wait for a day: it names only what is still open, and what was raised again since
	// has a call of its own.
	const written = JSON.parse(claimed.findings) as { id: string }[];
	const { results: stillOpen } = await db.$client
		.prepare(
			`SELECT id FROM finding WHERE organization_id = ?1 AND resolved_at IS NULL AND dismissed_at IS NULL
				AND raised_at <= ?2 AND id IN (SELECT value FROM json_each(?3))`,
		)
		.bind(
			claimed.organization_id,
			claimed.created_at,
			JSON.stringify(written.map((finding) => finding.id)),
		)
		.all<{ id: string }>();
	const open = new Set(stillOpen.map((row) => row.id));
	const current = written.filter((finding) => open.has(finding.id));
	if (written.length > 0 && current.length === 0) {
		await db.$client.prepare("DELETE FROM webhook_delivery WHERE id = ?1").bind(id).run();
		return undefined;
	}
	const sealer = await sealerFor(deps.settings, claimed.organization_id);
	const refused = refusedAddress(target.url, deps.origin) !== null;
	let secret: string | null = null;
	if (!refused && isSealer(sealer)) {
		try {
			secret = await sealer.open(secretPlace(claimed.organization_id), target.secret_sealed);
		} catch {
			console.error("webhook: the signing secret could not be opened");
		}
	}
	// Nothing was sent, so the receiver has not failed: the call waits, and nobody is told it does.
	if (secret === null) {
		await db.$client
			.prepare(
				`UPDATE webhook_delivery SET status = ?2, next_attempt_at = ?3, response_status = NULL, updated_at = ?4
				WHERE id = ?1 AND status = 'pending'`,
			)
			.bind(
				id,
				now - claimed.created_at >= UNSENT_KEPT_MS ? "failed" : "pending",
				now + Math.min(FIRST_PAUSE_MS * 2 ** (claimed.attempts - 1), UNSENT_PAUSE_MS),
				now,
			)
			.run();
		return refused ? undefined : "unsent";
	}
	const page = deps.origin && `${deps.origin}/${encodeURIComponent(target.slug)}/findings`;
	const findings = current.map((finding) => ({
		...finding,
		...(page && { url: page }),
	}));
	const answered = await post(
		target.url,
		secret,
		id,
		JSON.stringify({
			type: "finding.new",
			timestamp: new Date(claimed.created_at).toISOString(),
			data: { workspace: { id: claimed.organization_id, slug: target.slug }, findings },
		}),
	);
	const last = claimed.created_at + GIVE_UP_AFTER_MS;
	const status = answered.ok ? "delivered" : now >= last - DUE_SOON_MS ? "failed" : "pending";
	await db.$client
		.prepare(
			`UPDATE webhook_delivery SET status = ?2, next_attempt_at = ?3, response_status = ?4, updated_at = ?5
			WHERE id = ?1 AND status = 'pending'`,
		)
		.bind(
			id,
			status,
			Math.min(now + FIRST_PAUSE_MS * 2 ** (claimed.attempts - 1), last),
			answered.status,
			now,
		)
		.run();
	// The owners are told of the first call given up, and again only after one has arrived.
	if (answered.ok) {
		await db.$client
			.prepare(
				"UPDATE finding_webhook SET gave_up_at = NULL, owners_told_at = NULL WHERE organization_id = ?1 AND gave_up_at IS NOT NULL",
			)
			.bind(claimed.organization_id)
			.run();
	} else if (status === "failed") {
		await db.$client
			.prepare(
				"UPDATE finding_webhook SET gave_up_at = ?2 WHERE organization_id = ?1 AND gave_up_at IS NULL",
			)
			.bind(claimed.organization_id, now)
			.run();
	}
	return answered.ok;
}

/**
 * The hourly run calls this after the scans and the emails, so no scan ever waits for a receiver:
 * it writes the calls for new findings, sends those that are due, and drops old finished ones.
 */
export async function deliverWebhooks(
	deps: DeliverDeps,
	now = Date.now(),
): Promise<{ sent: number; failed: number; unwritten: number; broken: number }> {
	const { db } = deps;
	const unwritten = await queue(db, now);
	const { results } = await db.$client
		.prepare(
			`SELECT id FROM webhook_delivery WHERE status = 'pending' AND next_attempt_at <= ?1
			ORDER BY next_attempt_at, id LIMIT ${CALLS_PER_RUN}`,
		)
		.bind(now + DUE_SOON_MS)
		.all<{ id: string }>();
	// `broken`: attempts our side failed (D1, a claim, the secret). A receiver that answers badly is
	// `failed` only: its workspace's matter, shown and mailed to its owners (AGT-420).
	const done = { sent: 0, failed: 0, unwritten, broken: 0 };
	for (let from = 0; from < results.length; from += AT_ONCE) {
		const outcomes = await Promise.allSettled(
			results.slice(from, from + AT_ONCE).map(({ id }) => attempt(deps, id, now)),
		);
		for (const one of outcomes) {
			if (one.status === "rejected") {
				done.failed++;
				done.broken++;
			} else if (one.value === "unsent") done.broken++;
			else if (one.value === false) done.failed++;
			else if (one.value) done.sent++;
		}
	}
	await db.$client
		.prepare("DELETE FROM webhook_delivery WHERE status <> 'pending' AND updated_at < ?1")
		.bind(now - KEPT_MS)
		.run();
	return done;
}
