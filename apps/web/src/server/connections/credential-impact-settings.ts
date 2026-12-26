import {
	credentialImpactIncidentId,
	parseRepositoryName,
	type RepositoryName,
} from "@gateweave/guard-scan";
import * as v from "valibot";
import type { Database } from "../db";

export interface CredentialImpactSettings {
	/** Deployment-owned pilot binding. With no valid binding, collecting impact is disabled. */
	CREDENTIAL_IMPACT_SOURCE?: string | undefined;
}

const incidentMapping = v.strictObject({
	issue: v.pipe(v.string(), v.regex(/^SEC-[1-9][0-9]{0,5}$/)),
	// Each source journal can contain up to 1000 revisions for one incident.
	legacyRevision: v.pipe(
		v.number(),
		v.safeInteger(),
		v.minValue(0),
		v.maxValue(Number.MAX_SAFE_INTEGER - 1000),
	),
});

const sourceSchema = v.strictObject({
	workspaceId: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{1,128}$/)),
	repositoryId: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
	repository: v.pipe(v.string(), v.minLength(1), v.maxLength(140)),
	componentLabels: v.pipe(
		v.unknown(),
		v.check((value) => !Array.isArray(value)),
		v.record(
			v.pipe(v.string(), v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
			v.pipe(
				v.string(),
				v.trim(),
				v.minLength(1),
				v.maxLength(80),
				v.check((value) => !/[\p{Cc}\p{Cf}]/u.test(value)),
			),
		),
	),
	projectionV2: v.optional(
		v.pipe(
			v.pipe(
				v.unknown(),
				v.check((value) => !Array.isArray(value)),
				v.record(v.pipe(v.string(), v.regex(credentialImpactIncidentId)), incidentMapping),
			),
			v.check((value) => {
				const entries = Object.values(value);
				return (
					entries.length >= 1 &&
					entries.length <= 20 &&
					new Set(entries.map(({ issue }) => issue)).size === entries.length
				);
			}),
		),
	),
});

export interface CredentialImpactBinding {
	workspaceId: string;
	repositoryId: number;
	repository: RepositoryName;
	componentLabels: ReadonlyMap<string, string>;
	projectionV2?: ReadonlyMap<string, v.InferOutput<typeof incidentMapping>>;
}

export function credentialImpactBinding(
	settings: CredentialImpactSettings,
): CredentialImpactBinding | null {
	const configured = settings.CREDENTIAL_IMPACT_SOURCE;
	if (!configured || configured.length > 65536) return null;
	try {
		const parsed = v.safeParse(sourceSchema, JSON.parse(configured));
		if (!parsed.success) return null;
		const { workspaceId, repositoryId, repository, componentLabels, projectionV2 } = parsed.output;
		const name = parseRepositoryName(repository);
		if (!name || repository !== `${name.owner}/${name.name}` || !Number.isSafeInteger(repositoryId))
			return null;
		return {
			workspaceId,
			repositoryId,
			repository: name,
			componentLabels: new Map(Object.entries(componentLabels)),
			...(projectionV2 ? { projectionV2: new Map(Object.entries(projectionV2)) } : {}),
		};
	} catch {
		return null;
	}
}

export function credentialImpactTarget(binding: CredentialImpactBinding): string {
	return `${binding.repository.owner}/${binding.repository.name}`.toLowerCase();
}

export async function changeCredentialImpactFeed(
	db: Database,
	settings: CredentialImpactSettings,
	workspaceId: string,
	connectionId: string,
	enabled: boolean,
	now = Date.now(),
): Promise<boolean> {
	if (!enabled) {
		await db.$client.batch([
			db.$client
				.prepare(
					"DELETE FROM credential_impact_feed WHERE organization_id = ?1 AND connection_id = ?2",
				)
				.bind(workspaceId, connectionId),
			db.$client
				.prepare(
					`UPDATE credential_impact_revision SET notice_state = 'settled'
				 WHERE organization_id = ?1 AND connection_id = ?2 AND notice_state = 'pending'`,
				)
				.bind(workspaceId, connectionId),
		]);
		return true;
	}
	const binding = credentialImpactBinding(settings);
	if (!binding || binding.workspaceId !== workspaceId) return false;
	const target = credentialImpactTarget(binding);
	await db.$client
		.prepare(
			`INSERT INTO credential_impact_feed (connection_id, organization_id, binding_id, enabled_at, next_scan_at)
		 SELECT id, organization_id, ?1, ?2, ?2 FROM connection
		 WHERE id = ?3 AND organization_id = ?4 AND kind = 'github'
		 AND github_repository_id = ?5 AND lower(target) = ?6
		 ON CONFLICT(organization_id) DO NOTHING`,
		)
		.bind(crypto.randomUUID(), now, connectionId, workspaceId, binding.repositoryId, target)
		.run();
	const active = await db.$client
		.prepare(
			`SELECT feed.connection_id FROM credential_impact_feed AS feed JOIN connection AS link
		 ON link.id = feed.connection_id AND link.organization_id = feed.organization_id
		 WHERE feed.organization_id = ?1 AND feed.connection_id = ?2 AND link.kind = 'github'
		 AND link.github_repository_id = ?3 AND lower(link.target) = ?4`,
		)
		.bind(workspaceId, connectionId, binding.repositoryId, target)
		.first();
	return active !== null;
}
