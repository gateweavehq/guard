import * as v from "valibot";

export const nonNegativeInteger = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
export const positiveInteger = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

// The upstream format requires seconds and a zone, with arbitrary fractional precision.
export const offsetTimestamp = v.pipe(
	v.string(),
	v.regex(
		/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/,
	),
	v.check((value) => {
		const day = value.slice(0, 10);
		const time = Date.parse(`${day}T00:00:00Z`);
		return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day;
	}),
);
