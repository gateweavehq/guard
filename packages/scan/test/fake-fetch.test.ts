import { describe, expect, it } from "vitest";
import { json } from "./fake-fetch";

describe("json", () => {
	it("keeps tuple response headers instead of spreading them as object keys", async () => {
		const response = json({ ok: true }, { headers: [["x-test", "yes"]] });
		expect(response.headers.get("x-test")).toBe("yes");
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(await response.json().then((body) => (body as { ok: boolean }).ok)).toBe(true);
	});

	it("lets a Headers object replace the default content type", () => {
		const response = json(
			{ ok: true },
			{ headers: new Headers({ "content-type": "application/problem+json" }) },
		);
		expect(response.headers.get("content-type")).toBe("application/problem+json");
	});
});
