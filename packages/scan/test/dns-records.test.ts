import { describe, expect, it } from "vitest";
import { hostsWithoutAddress, hostsWithoutRecords, recordNamesFor } from "../src/dns-records";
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

describe("hostsWithoutAddress", () => {
	/** A public resolver that knows these names, each by the record types it has. */
	function resolver(known: Record<string, string[]>, code = 3) {
		return fakeFetch((request) => {
			const query = new URL(request.url).searchParams;
			const types = known[query.get("name") ?? ""];
			if (!types) return json({ Status: code });
			const has = types.includes(query.get("type") ?? "");
			return json({ Status: 0, ...(has ? { Answer: [{ data: "192.0.2.1" }] } : {}) });
		});
	}

	it("answers the hosts with no address, and sends no token and no foreign name", async () => {
		const { fetch, requests } = resolver({
			"www.example.com": ["A"],
			"six.example.com": ["AAAA"],
			"example.com": [],
		});
		const without = await hostsWithoutAddress(
			ZONE,
			["app.example.com", "www.example.com", "six.example.com", "example.com", "other.org"],
			{ fetch },
		);
		expect([...without]).toEqual(["app.example.com", "example.com"]);
		expect(requests.every((one) => one.headers.get("authorization") === null)).toBe(true);
		expect(requests.some((one) => one.url.includes("other.org"))).toBe(false);
	});

	it("fails when the resolver cannot say, so the caller counts every error", async () => {
		const { fetch } = resolver({}, 2);
		await expect(hostsWithoutAddress(ZONE, ["app.example.com"], { fetch })).rejects.toMatchObject({
			failure: "unavailable",
		});
	});
});
