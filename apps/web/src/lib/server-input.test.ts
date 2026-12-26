import * as v from "valibot";
import { expect, it } from "vitest";
import { requiredText, serverInput } from "./server-input";

it("keeps the validation errors serialized by server functions", () => {
	expect(() => requiredText("")).toThrow(
		JSON.stringify(
			[
				{
					origin: "string",
					code: "too_small",
					minimum: 1,
					inclusive: true,
					path: [],
					message: "Too small: expected string to have >=1 characters",
				},
			],
			undefined,
			2,
		),
	);
	const read = serverInput(v.object({ slug: v.string() }));
	expect(() => Reflect.apply(read, null, [{}])).toThrow(
		JSON.stringify(
			[
				{
					expected: "string",
					code: "invalid_type",
					path: ["slug"],
					message: "Invalid input: expected string, received undefined",
				},
			],
			undefined,
			2,
		),
	);
	expect(read({ slug: "abc" })).toEqual({ slug: "abc" });
});
