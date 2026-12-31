import type { Zone } from "@gateweave/guard-scan";
import { describe, expect, it } from "vitest";
import {
	afterCheck,
	askSites,
	CHECKED_KINDS,
	type CheckedKind,
	type Fetcher,
	type HostQuestion,
	hostInZones,
	MAX_CHECKED_HOSTS,
	PARALLEL_HOSTS,
	type SiteRecord,
	type Verdict,
} from "./settings-check";

const zone: Zone = { id: "z", name: "shop.example", status: "active", plan: null };
const ask = (kinds: readonly CheckedKind[] = CHECKED_KINDS, host = zone.name): HostQuestion => ({
	host,
	zone,
	kinds,
});

/** A resolver that knows every name, or none. */
const dns = (address = true) =>
	({
		baseUrls: { dns: "https://dns.test/dns-query" },
		fetch: async () =>
			Response.json(
				address
					? { Status: 0, Answer: [{ name: "n", type: 1, TTL: 60, data: "192.0.2.1" }] }
					: { Status: 3 },
			),
	}) as Parameters<typeof askSites>[1];

const redirect = (to: string) => new Response(null, { status: 301, headers: { location: to } });
const hsts = (value = "max-age=31536000; includeSubDomains") =>
	new Response(null, { headers: { "strict-transport-security": value } });
const refuses = () => {
	throw new TypeError("connection refused");
};
const slow = () => {
	throw new DOMException("too slow", "TimeoutError");
};

async function verdicts(
	http: () => Response,
	https: () => Response,
	address = true,
): Promise<Record<string, Verdict["outcome"]>> {
	const fetcher: Fetcher = async (url) => (url.startsWith("http:") ? http() : https());
	const answers = await askSites([ask()], dns(address), fetcher);
	return Object.fromEntries(
		[...(answers.get(zone.name) ?? [])].map(([kind, verdict]) => [kind, verdict.outcome]),
	);
}
const every = (outcome: Verdict["outcome"]) =>
	Object.fromEntries(CHECKED_KINDS.map((kind) => [kind, outcome]));

describe("asking a site", () => {
	it("finds all three done by a site that redirects and sends HSTS", async () => {
		expect(await verdicts(() => redirect("https://shop.example/"), hsts)).toEqual(every("done"));
	});

	it("wants the redirect to be https on the same name", async () => {
		for (const to of ["https://other.example/", "http://shop.example/en", "/en"]) {
			const seen = await verdicts(() => redirect(to), hsts);
			expect(seen.always_https_not_enabled).toBe("lacks");
		}
		const plain = await verdicts(() => new Response(null), hsts);
		expect(plain.always_https_not_enabled).toBe("lacks");
	});

	it("wants a max-age above zero", async () => {
		for (const header of ["max-age=0", "includeSubDomains", ""]) {
			const seen = await verdicts(
				() => redirect("https://shop.example/"),
				() => hsts(header),
			);
			expect(seen.hsts_not_enabled).toBe("lacks");
			expect(seen.tls_not_enabled).toBe("done");
		}
	});

	it("calls a name silent that has no DNS answer, or no connection on either", async () => {
		expect(await verdicts(hsts, hsts, false)).toEqual(every("silent"));
		expect(await verdicts(refuses, refuses)).toEqual(every("silent"));
	});

	it("says https is missing where only http answers", async () => {
		expect(await verdicts(() => new Response(null), refuses)).toEqual(every("lacks"));
	});

	it("knows nothing from a timeout, a server error or a refusal", async () => {
		for (const status of [500, 522, 526, 401, 403, 429]) {
			const answer = () => new Response(null, { status });
			expect(await verdicts(answer, answer)).toEqual(every("unknown"));
		}
		expect(await verdicts(slow, slow)).toEqual(every("unknown"));
		expect(await verdicts(slow, refuses)).toEqual(every("unknown"));
		const limit = () => {
			throw new Error("Too many subrequests by single Worker invocation.");
		};
		expect(await verdicts(limit, limit)).toEqual(every("unknown"));
		const half = await verdicts(refuses, slow);
		expect(Object.values(half)).not.toContain("done");
		expect(Object.values(half)).not.toContain("silent");
	});

	it("knows nothing when the resolver fails", async () => {
		const answers = await askSites(
			[ask()],
			{ ...dns(), fetch: async () => new Response(null, { status: 503 }) },
			async () => {
				throw new Error("must not be asked");
			},
		);
		expect([...(answers.get(zone.name)?.values() ?? [])].map((one) => one.outcome)).toEqual([
			"unknown",
			"unknown",
			"unknown",
		]);
	});

	it("asks only for headers, follows nothing, and asks each name at most twice", async () => {
		const sent: [string, RequestInit][] = [];
		let open = 0;
		let most = 0;
		const questions = Array.from({ length: MAX_CHECKED_HOSTS }, (_, n) =>
			ask(CHECKED_KINDS, `n${n}.shop.example`),
		);
		await askSites(questions, dns(), async (url, init) => {
			sent.push([url, init]);
			most = Math.max(most, ++open);
			await new Promise((resolve) => setTimeout(resolve, 1));
			open--;
			return hsts();
		});
		expect(sent).toHaveLength(2 * MAX_CHECKED_HOSTS);
		expect(most).toBeLessThanOrEqual(2 * PARALLEL_HOSTS);
		for (const [url, init] of sent) {
			expect(url).toMatch(/^https?:\/\/n\d+\.shop\.example\/$/);
			expect(init).toMatchObject({ method: "HEAD", redirect: "manual" });
			expect(init.body).toBeUndefined();
			expect(Object.keys(init.headers as object)).toEqual(["User-Agent"]);
		}
	});

	it("takes only host names of the account's zones", () => {
		for (const name of ["shop.example", "www.shop.example"]) {
			expect(hostInZones(name, [zone])).toBe(zone);
		}
		for (const name of [
			"evilshop.example",
			"shop.example.other.example",
			"192.0.2.1",
			"*.shop.example",
			"www.shop.example:8080",
			"a@shop.example",
			"shop.example/path",
			"023e105f4ecef8ad9ca31a8372d0c353",
		]) {
			expect(hostInZones(name, [zone]), name).toBeNull();
		}
	});
});

describe("what a check does to a finding", () => {
	const done: Verdict = { outcome: "done", seen: "it redirects" };
	const lacks: Verdict = { outcome: "lacks", seen: "it does not" };
	const run = (verdictsOfScans: (Verdict | undefined)[]) => {
		let record: SiteRecord | undefined;
		return verdictsOfScans.map((verdict, scan) => {
			record = afterCheck(record, "moderate", verdict, scan + 1);
			return record;
		});
	};
	const states = (records: SiteRecord[]) =>
		records.map((record) => (record.resolvedAt === null ? "open" : "closed"));

	it("closes with a note, and opens again when a later scan sees otherwise", () => {
		const [closed, again] = run([done, lacks]);
		expect(closed).toMatchObject({
			resolvedAt: 1,
			siteNote: "The site does this itself: it redirects.",
		});
		expect(again).toMatchObject({ resolvedAt: null, siteNote: "Seen at the site: it does not." });
	});

	it("does not open and close a flapping site's finding on every scan", () => {
		const records = run([done, lacks, done, lacks, done, lacks, done, lacks]);
		expect(states(records)).toEqual(["closed", ...Array(7).fill("open")]);
		expect(states(run([done, lacks, done, done, done]))).toEqual([
			"closed",
			"open",
			"open",
			"closed",
			"closed",
		]);
	});

	it("keeps a silent name open at low severity", () => {
		const [silent] = run([{ outcome: "silent" }]);
		expect(silent).toMatchObject({
			resolvedAt: null,
			severity: "low",
			siteNote: "This name does not answer.",
		});
	});

	it("changes nothing when the check is uncertain or the name was not asked", () => {
		for (const uncertain of [{ outcome: "unknown" } as const, undefined]) {
			const [first] = run([uncertain]);
			expect(first).toMatchObject({ resolvedAt: null, severity: "moderate", siteNote: null });
			const [closed, stillClosed] = run([done, uncertain]);
			expect(stillClosed).toMatchObject({
				resolvedAt: closed?.resolvedAt,
				siteNote: closed?.siteNote,
			});
			const [silent, stillSilent] = run([{ outcome: "silent" }, uncertain]);
			expect(stillSilent).toMatchObject({ severity: "low", siteNote: silent?.siteNote });
		}
	});
});
