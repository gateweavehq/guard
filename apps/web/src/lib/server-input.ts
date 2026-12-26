import * as v from "valibot";
import { expected, lengthError } from "./input-validation";

// Start serializes validation problems as JSON. These calls take a string or a flat
// object of strings. Keep the prior public fields and never serialize the input.
export function serverInput<T extends v.GenericSchema>(schema: T) {
	return (input: v.InferInput<T>): v.InferOutput<T> => {
		const result = v.safeParse(schema, input);
		if (result.success) return result.output;
		const issues = result.issues.map((issue) => {
			const path = issue.path?.map((item) => item.key) ?? [];
			if (issue.type === "min_length" || issue.type === "max_length") {
				const min = issue.type === "min_length";
				return {
					origin: "string",
					code: min ? "too_small" : "too_big",
					[min ? "minimum" : "maximum"]: issue.requirement,
					inclusive: true,
					path,
					message: lengthError(issue),
				};
			}
			const object = issue.type === "object" && !path.length;
			const type = object ? "object" : "string";
			return {
				expected: type,
				code: "invalid_type",
				path: object ? [] : path,
				message: expected(type)(issue),
			};
		});
		if (Array.isArray(input) && schema.type === "object")
			throw new Error(
				JSON.stringify(
					[
						{
							expected: "object",
							code: "invalid_type",
							path: [],
							message: "Invalid input: expected object, received array",
						},
					],
					undefined,
					2,
				),
			);
		throw new Error(JSON.stringify(issues, undefined, 2));
	};
}

export const requiredText = serverInput(v.pipe(v.string(), v.minLength(1)));
