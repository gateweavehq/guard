import { expect, it } from "vitest";
import { accountTokenRecord } from "../src/account-tokens";
import { parseCredentialImpactProjection } from "../src/credential-impact";
import { readJson } from "../src/http";
import { parseBunLock, parseNpmLock } from "../src/lockfiles";

const token = { id: "sample", status: "active" };
const read = (input: unknown) => readJson("cloudflare", Response.json(input), accountTokenRecord);

it("strips unrelated keys and keeps nulls and valid offsets", async () => {
	for (const issued_on of [null, "2024-02-29T13:15:00Z", "2024-02-29T13:15:12.12345-04:00"]) {
		await expect(read({ ...token, issued_on, ignored: true })).resolves.toStrictEqual({
			...token,
			issued_on,
		});
	}
});
it("keeps the upstream error for invalid values", async () => {
	for (const patch of [
		{ issued_on: "2024-02-29T13:15Z" },
		{ id: "" },
		{ status: "new" },
		{ issued_on: "2025-02-29T13:15Z" },
		{ issued_on: "2024-02-29T13:15:00" },
		{ issued_on: "2024-02-29T24:00Z" },
	]) {
		await expect(read({ ...token, ...patch })).rejects.toMatchObject({
			message: "cloudflare sent an unexpected answer",
			status: 200,
		});
	}
});
it("distinguishes omitted and explicit undefined under strict projections", () => {
	const row = { version: 1, incidents: [] };
	expect(parseCredentialImpactProjection(row)).toStrictEqual(row);
	expect(() => parseCredentialImpactProjection({ ...row, extra: undefined })).toThrow(
		"Invalid credential impact projection",
	);
});
it("keeps lockfile version and tuple checks", () => {
	expect(() => parseBunLock(JSON.stringify({ lockfileVersion: 1, packages: [] }))).toThrow();
	for (const parse of [parseNpmLock, parseBunLock]) {
		expect(() =>
			parse(JSON.stringify({ lockfileVersion: Number.MAX_SAFE_INTEGER + 1, packages: {} })),
		).toThrow();
	}
	expect(() =>
		parseBunLock(JSON.stringify({ lockfileVersion: 1, packages: { foo: [] } })),
	).toThrow();
});
