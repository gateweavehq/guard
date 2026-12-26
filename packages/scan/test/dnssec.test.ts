import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { dnssecRecord, readDnssec } from "../src/dnssec";
import { fakeFetch, json } from "./fake-fetch";

const TOKEN = "test-token-that-must-not-leak";
const ZONE = "a".repeat(32);

describe("readDnssec", () => {
	it("keeps the state and when it changed, and nothing of the keys", async () => {
		const { fetch, requests } = fakeFetch(() =>
			json({
				success: true,
				result: {
					status: "pending",
					modified_on: "2026-12-01T00:00:00Z",
					digest: "48E939042E82C22542CB377B580DFDC52A361CEFDC72E7F9107E2B6BD9306A45",
					public_key: "mdsswUyr3DPW132mOi8V9xESWE8jTo0d",
					ds: "example.com. 3600 IN DS 2371 13 2 48E9",
				},
			}),
		);
		const dnssec = await readDnssec({ token: TOKEN }, ZONE, { fetch });
		expect(dnssec).toEqual({ status: "pending", modifiedOn: "2026-12-01T00:00:00Z" });
		expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
		expect(new URL(requests[0]?.url ?? "").pathname).toBe(`/client/v4/zones/${ZONE}/dnssec`);
	});

	it("drops every field but the state and its date at the boundary itself", () => {
		// Held to the parsed object, not to what readDnssec makes of it: a schema that let the key,
		// the digest or the DS record through would fail here even if nothing used them yet.
		const parsed = v.parse(dnssecRecord, {
			status: "active",
			modified_on: "2026-12-01T00:00:00Z",
			digest: "48E939042E82C22542CB377B580DFDC52A361CEFDC72E7F9107E2B6BD9306A45",
			public_key: "mdsswUyr3DPW132mOi8V9xESWE8jTo0d",
			ds: "example.com. 3600 IN DS 2371 13 2 48E9",
			key_tag: 2371,
			flags: 257,
		});
		expect(Object.keys(parsed).sort()).toEqual(["modified_on", "status"]);
	});

	it("reads disabled with no date as disabled: a zone that never had DNSSEC", async () => {
		const { fetch } = fakeFetch(() =>
			json({ success: true, result: { status: "disabled", modified_on: null } }),
		);
		expect(await readDnssec({ token: TOKEN }, ZONE, { fetch })).toEqual({
			status: "disabled",
			modifiedOn: null,
		});
	});

	it("refuses a status it does not know rather than guess", async () => {
		const { fetch } = fakeFetch(() => json({ success: true, result: { status: "half-on" } }));
		await expect(readDnssec({ token: TOKEN }, ZONE, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it("refuses a malformed date rather than read it as unknown", async () => {
		const { fetch } = fakeFetch(() =>
			json({ success: true, result: { status: "pending", modified_on: "last week" } }),
		);
		await expect(readDnssec({ token: TOKEN }, ZONE, { fetch })).rejects.toMatchObject({
			failure: "invalid_response",
		});
	});

	it("says forbidden without the permission, and never asks for a bad zone id", async () => {
		const refused = fakeFetch(() => json({ success: false }, { status: 403 }));
		await expect(
			readDnssec({ token: TOKEN }, ZONE, { fetch: refused.fetch }),
		).rejects.toMatchObject({ failure: "forbidden" });
		const bad = fakeFetch(() => json({}));
		await expect(readDnssec({ token: TOKEN }, "../x", { fetch: bad.fetch })).rejects.toMatchObject({
			failure: "not_found",
		});
		expect(bad.requests).toHaveLength(0);
	});
});
