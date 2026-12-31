import * as v from "valibot";
import { CLOUDFLARE_API } from "./cloudflare";
import { UpstreamError } from "./errors";
import { apiBase, type FetchOptions, readJson, send } from "./http";

// Which host names of a zone have no DNS record, read with Zone › DNS › Read, the optional
// permission DNSSEC reads with. A scan sends requests for names it invents, such as
// `app.<zone>`, and Cloudflare answers those with 530 because no server stands behind them: no
// visitor of the site meets that error. Only whether a record exists is read; its content and
// type are dropped at the boundary.

const ZONE_ID = /^[0-9a-f]{32}$/;

/** Cloudflare's public resolver, which anyone may ask over HTTPS. */
export const DNS_QUERY_API = "https://cloudflare-dns.com/dns-query";

const NO_ERROR = 0;
const NO_SUCH_NAME = 3;

const queryResponse = v.object({
	Status: v.number(),
	Answer: v.optional(v.array(v.unknown())),
});

const recordsResponse = v.object({
	success: v.literal(true),
	result: v.array(v.object({ name: v.string() })),
});

/**
 * The names a record for `host` could have: its own, and a wildcard at each level up to the zone,
 * since Cloudflare answers a name a wildcard covers. Null for a host outside the zone.
 */
export function recordNamesFor(host: string, zoneName: string): string[] | null {
	const name = host.toLowerCase().replace(/\.$/, "");
	const zone = zoneName.toLowerCase();
	if (name !== zone && !name.endsWith(`.${zone}`)) return null;
	const names = [name];
	let parent = name;
	while (parent !== zone) {
		parent = parent.slice(parent.indexOf(".") + 1);
		names.push(`*.${parent}`);
	}
	return names;
}

async function hasRecord(
	account: { readonly token: string },
	zoneId: string,
	name: string,
	options: FetchOptions,
): Promise<boolean> {
	const url = new URL(
		`${apiBase(options, "cloudflare", CLOUDFLARE_API)}/zones/${zoneId}/dns_records`,
	);
	url.searchParams.set("name", name);
	url.searchParams.set("per_page", "5");
	const response = await send(
		"cloudflare",
		url.toString(),
		{ headers: { Authorization: `Bearer ${account.token}`, Accept: "application/json" } },
		options,
	);
	const { result } = await readJson("cloudflare", response, recordsResponse);
	return result.length > 0;
}

/**
 * Of `hosts`, the ones with no DNS record of their own and none a wildcard gives them. A host
 * outside the zone is never in the answer, so its errors are counted. Throws when DNS cannot be
 * read, and the caller then counts every error as before.
 */
export async function hostsWithoutRecords(
	account: { readonly token: string },
	zone: { readonly id: string; readonly name: string },
	hosts: readonly string[],
	options: FetchOptions = {},
): Promise<Set<string>> {
	if (!ZONE_ID.test(zone.id)) {
		throw new UpstreamError("cloudflare", "not_found", "That is not a Cloudflare zone id");
	}
	const without = new Set<string>();
	for (const host of hosts) {
		const names = recordNamesFor(host, zone.name);
		if (!names) continue;
		let found = false;
		for (const name of names) {
			if (await hasRecord(account, zone.id, name, options)) {
				found = true;
				break;
			}
		}
		if (!found) without.add(host);
	}
	return without;
}

/**
 * Of `hosts`, the ones public DNS gives no address, for a token that may not read the zone's
 * records. A proxied record answers with Cloudflare's own addresses, so a name with neither an A nor
 * an AAAA answer has no record a visitor could reach. A host outside the zone is never asked about.
 * Throws when the resolver fails or answers anything but "here it is" and "no such name".
 */
export async function hostsWithoutAddress(
	zone: { readonly name: string },
	hosts: readonly string[],
	options: FetchOptions = {},
): Promise<Set<string>> {
	const without = new Set<string>();
	for (const host of hosts) {
		if (!recordNamesFor(host, zone.name)) continue;
		if (!(await hasAddress(host, options))) without.add(host);
	}
	return without;
}

async function hasAddress(host: string, options: FetchOptions): Promise<boolean> {
	for (const type of ["A", "AAAA"]) {
		const url = new URL(apiBase(options, "dns", DNS_QUERY_API));
		url.searchParams.set("name", host);
		url.searchParams.set("type", type);
		const response = await send(
			"dns",
			url.toString(),
			{ headers: { Accept: "application/dns-json" } },
			options,
		);
		const answer = await readJson("dns", response, queryResponse);
		if (answer.Status === NO_SUCH_NAME) return false;
		if (answer.Status !== NO_ERROR) {
			throw new UpstreamError("dns", "unavailable", `dns answered with code ${answer.Status}`);
		}
		if (answer.Answer?.length) return true;
	}
	return false;
}
