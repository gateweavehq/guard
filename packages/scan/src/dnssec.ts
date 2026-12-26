import * as v from "valibot";
import { CLOUDFLARE_API } from "./cloudflare";
import { UpstreamError } from "./errors";
import { apiBase, type FetchOptions, readJson, send } from "./http";
import { offsetTimestamp } from "./validation";

// A zone's DNSSEC state, read with Zone › DNS › Read, an optional permission. Only the state and
// when it last changed are kept: the zone's keys and digests are public, but nothing here needs them.
// Cloudflare's states (https://developers.cloudflare.com/dns/dnssec/dnssec-states/): `disabled` with
// no `modified_on` is a zone that never had DNSSEC, or had it deleted; `pending` is DNSSEC turned on
// with no DS record at the registrar yet; `pending-disabled` is DNSSEC turned off with the DS record
// still there.

export type DnssecStatus = "active" | "pending" | "disabled" | "pending-disabled" | "error";

export interface Dnssec {
	readonly status: DnssecStatus;
	/** When the state last changed, or null when Cloudflare did not say. */
	readonly modifiedOn: string | null;
}

const ZONE_ID = /^[0-9a-f]{32}$/;

/**
 * A zone's DNSSEC record as it crosses the boundary: only these two keys, so its keys, digest and
 * DS record are dropped here. Exported for the test that holds it to that.
 */
export const dnssecRecord = v.object({
	status: v.picklist(["active", "pending", "disabled", "pending-disabled", "error"]),
	// A malformed date fails the read rather than read as unknown: an unknown date makes a pending
	// zone too new to report, which would close a finding that is still true.
	modified_on: v.nullish(offsetTimestamp),
});

const dnssecResponse = v.object({ success: v.literal(true), result: dnssecRecord });

/** A zone's DNSSEC state. A status Cloudflare adds later is an `invalid_response`, never a guess. */
export async function readDnssec(
	account: { readonly token: string },
	zoneId: string,
	options: FetchOptions = {},
): Promise<Dnssec> {
	if (!ZONE_ID.test(zoneId)) {
		throw new UpstreamError("cloudflare", "not_found", "That is not a Cloudflare zone id");
	}
	const response = await send(
		"cloudflare",
		`${apiBase(options, "cloudflare", CLOUDFLARE_API)}/zones/${zoneId}/dnssec`,
		{ headers: { Authorization: `Bearer ${account.token}`, Accept: "application/json" } },
		options,
	);
	const { result } = await readJson("cloudflare", response, dnssecResponse);
	return { status: result.status, modifiedOn: result.modified_on ?? null };
}
