import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { auditRecord } from "./audit-log";

describe("an audit log entry at the boundary", () => {
	it("keeps only the fields named, and of the two bodies only three of their own", () => {
		const parsed = v.parse(auditRecord, {
			id: "e1",
			account: { name: "n" },
			action: { type: "update", result: "success", time: "2026-12-01T00:00:00Z", description: "d" },
			actor: { type: "user", context: "dash", token_id: "t", email: "e", ip_address: "i" },
			raw: { uri: "u", user_agent: "a" },
			resource: {
				id: "r",
				product: "p",
				type: "y",
				scope: {},
				request: { proxied: false, secret: "s", expression: "x" },
				response: "not an object",
			},
			zone: { id: "z", name: "n" },
		});
		expect(parsed).toEqual({
			id: "e1",
			action: { type: "update", result: "success", time: "2026-12-01T00:00:00Z" },
			actor: { type: "user", context: "dash", token_id: "t" },
			resource: { id: "r", product: "p", type: "y", request: { proxied: false }, response: null },
			zone: { id: "z" },
		});
	});
});
