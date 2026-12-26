import * as v from "valibot";
import { parseRepositoryName } from "./repository-name";

const utcTimestamp = v.pipe(
	v.string(),
	v.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/),
	v.check((value) => {
		const time = Date.parse(value);
		const iso = value.length === 20 ? `${value.slice(0, -1)}.000Z` : value;
		return Number.isFinite(time) && new Date(time).toISOString() === iso;
	}),
);

function boundedArray<Item extends v.GenericSchema>(item: Item, min: number, max: number) {
	// Check the count before visiting any entries.
	return v.pipe(
		v.custom<unknown[]>(
			(value) => Array.isArray(value) && value.length >= min && value.length <= max,
		),
		v.array(item),
	);
}

function unique(values: string[]) {
	return new Set(values).size === values.length;
}

const verifiedRunSchema = v.strictObject({
	repository: v.pipe(
		v.string(),
		v.maxLength(140),
		v.check((value) => {
			const parsed = parseRepositoryName(value);
			return parsed !== null && value === `${parsed.owner}/${parsed.name}`;
		}),
	),
	runId: v.pipe(v.string(), v.regex(/^[1-9][0-9]{0,19}$/)),
	from: utcTimestamp,
	to: utcTimestamp,
});

const impactSchema = v.pipe(
	v.strictObject({
		component: v.pipe(v.string(), v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
		dependency: v.picklist(["confirmed", "different-credential", "unknown"]),
		health: v.picklist(["reachable", "outage", "unknown"]),
		verifiedRuns: v.optional(
			v.pipe(
				boundedArray(verifiedRunSchema, 1, 3),
				v.check((runs) =>
					unique(runs.map(({ repository, runId }) => `${repository.toLowerCase()}/${runId}`)),
				),
			),
		),
	}),
	v.check(
		(row) =>
			!Object.hasOwn(row, "verifiedRuns") ||
			(row.dependency === "different-credential" && row.verifiedRuns !== undefined),
	),
);

const incidentFields = {
	observedAt: utcTimestamp,
	severity: v.picklist(["high", "critical"]),
	state: v.picklist(["active-exposure", "contained", "resolved"]),
	nextAction: v.picklist([
		"verify-consumers",
		"verify-replacement",
		"revoke-old-credential",
		"review-activity",
		"close",
	]),
	impact: v.pipe(
		boundedArray(impactSchema, 1, 12),
		v.check((entries) => unique(entries.map(({ component }) => component))),
	),
};

function validRunWindows({
	observedAt,
	impact,
}: {
	observedAt: string;
	impact: v.InferOutput<typeof impactSchema>[];
}) {
	const observedTime = Date.parse(observedAt);
	return impact.every(
		({ verifiedRuns }) =>
			verifiedRuns?.every(({ from, to }) => {
				const end = Date.parse(to);
				return Date.parse(from) <= end && end <= observedTime;
			}) ?? true,
	);
}

const incidentSchema = v.pipe(
	v.strictObject({
		...incidentFields,
		issue: v.pipe(v.string(), v.regex(/^SEC-[1-9][0-9]{0,5}$/)),
		revision: v.pipe(
			v.number(),
			v.safeInteger(),
			v.minValue(1),
			v.maxValue(Number.MAX_SAFE_INTEGER),
		),
	}),
	v.check((row) => validRunWindows(row)),
);

export const credentialImpactIncidentId = /^inc-[a-f0-9]{32}$/;
const sourceRevision = v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(1000));
const trackKey = /^[a-z][a-z0-9]+-[1-9][0-9]*$/i;
const sourceIncidentSchema = v.pipe(
	v.strictObject({
		...incidentFields,
		incidentId: v.pipe(v.string(), v.regex(credentialImpactIncidentId)),
		observationId: v.pipe(v.string(), v.regex(/^obs-[a-f0-9]{32}$/)),
		revision: sourceRevision,
		materialRevision: sourceRevision,
	}),
	v.check((row) => validRunWindows(row)),
	v.check(({ revision, materialRevision }) => materialRevision <= revision),
	v.check(({ impact }) =>
		impact.every(
			({ component, dependency, verifiedRuns }) =>
				!trackKey.test(component) &&
				(dependency !== "different-credential" || verifiedRuns !== undefined) &&
				(verifiedRuns?.every(({ repository }) =>
					repository.split("/").every((part) => !trackKey.test(part)),
				) ??
					true),
		),
	),
);

const projectionSchema = v.strictObject({
	version: v.literal(1),
	incidents: v.pipe(
		boundedArray(incidentSchema, 0, 20),
		v.check((incidents) => unique(incidents.map(({ issue }) => issue))),
	),
});

export type CredentialImpactIncident = v.InferOutput<typeof incidentSchema>;
export type CredentialImpactSourceIncident = v.InferOutput<typeof sourceIncidentSchema>;

const sourceProjectionSchema = v.strictObject({
	version: v.literal(2),
	incidents: v.pipe(
		boundedArray(sourceIncidentSchema, 0, 20),
		v.check(
			(incidents) =>
				unique(incidents.map(({ incidentId }) => incidentId)) &&
				unique(incidents.map(({ observationId }) => observationId)),
		),
	),
});

function parseProjection<Projection>(
	value: unknown,
	schema: v.GenericSchema<unknown, Projection>,
): Projection {
	try {
		const result = v.safeParse(schema, value);
		if (result.success) return result.output;
	} catch {
		// An unknown value can throw during property access. Discard that error too.
	}
	throw new Error("Invalid credential impact projection");
}

export function parseCredentialImpactProjection(value: unknown) {
	return parseProjection(value, projectionSchema);
}

export function parseCredentialImpactSourceProjection(value: unknown) {
	return parseProjection(value, sourceProjectionSchema);
}
