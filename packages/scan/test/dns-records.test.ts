import { describe, expect, it } from "vitest";
import { hostsWithoutRecords, recordNamesFor } from "../src/dns-records";
import { fakeFetch, json } from "./fake-fetch";

const TOKEN = "test-token-that-must-not-leak";
const ZONE = { id: "a".repeat(32), name: "example.com" };

/** Cloudflare's record list, answering a name filter with the records of that exact name. */
function records(names: string[]) {
	return fakeFetch((request) => {
		const name = new URL(request.url).searchParams.get("name");
		const result = names
			.filter((one) => one === name)
			.map((one) => ({ id: "r1", name: one, type: "A", content: "192.0.2.1", ttl: 1 }));
		return json({ success: true, result });
	});
}

describe("recordNamesFor", () => {
	it("names the host and a wildcard at each level up to the zone", () => {
		expect(recordNamesFor("app.clearcote.example.com", "example.com")).toEqual([
			"app.clearcote.example.com",
			"*.clearcote.example.com",
			"*.example.com",
		]);
		expect(recordNamesFor("Example.com.", "example.com")).toEqual(["example.com"]);
	});

	it("refuses a host outside the zone, also one that only ends in its letters", () => {
		expect(recordNamesFor("other.org", "example.com")).toBeNull();
		expect(recordNamesFor("badexample.com", "example.com")).toBeNull();
	});
});

describe("hostsWithoutRecords", () => {
	it("answers the hosts that neither a record nor a wildcard covers", async () => {
		const { fetch, requests } = records(["example.com", "www.example.com", "*.dev.example.com"]);
		const without = await hostsWithoutRecords(
			{ token: TOKEN },
			ZONE,
			["app.clearcote.example.com", "www.example.com", "api.dev.example.com", "other.org"],
			{ fetch },
		);
		expect([...without]).toEqual(["app.clearcote.example.com"]);
		expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
		expect(new URL(requests[0]?.url ?? "").pathname).toBe(
			`/client/v4/zones/${ZONE.id}/dns_records`,
		);
		// A host outside the zone is never asked about, so its errors stay counted.
		expect(requests.some((one) => one.url.includes("other.org"))).toBe(false);
	});

	it("counts a host as covered by a wildcard at the zone's top", async () => {
		const { fetch } = records(["*.example.com"]);
		const without = await hostsWithoutRecords({ token: TOKEN }, ZONE, ["a.b.example.com"], {
			fetch,
		});
		expect(without.size).toBe(0);
	});

	it("fails when DNS cannot be read, so the caller counts every error", async () => {
		const { fetch } = fakeFetch(() =>
			json({ success: false, errors: [{ code: 10000 }] }, { status: 403 }),
		);
		await expect(
			hostsWithoutRecords({ token: TOKEN }, ZONE, ["app.example.com"], { fetch }),
		).rejects.toMatchObject({ failure: "forbidden" });
	});
});
