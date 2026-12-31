/**
 * One signed call, in the form Gateweave Track's webhooks have (Standard Webhooks), so that one
 * receiver serves both: `webhook-id`, `webhook-timestamp` in seconds, and `webhook-signature`,
 * `v1,` and an HMAC-SHA256 of `id.timestamp.body` keyed by the bytes of the `whsec_` secret.
 */

const SECRET_PREFIX = "whsec_";
/** Standard base64, as Track and Standard Webhooks write it; `../base64` writes the URL form. */
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** How long a receiver has to answer. */
export const DELIVERY_TIMEOUT_MS = 10_000;

export function newSecret(): string {
	return `${SECRET_PREFIX}${toBase64(crypto.getRandomValues(new Uint8Array(32)))}`;
}

export async function sign(
	secret: string,
	id: string,
	timestamp: number,
	body: string,
): Promise<string> {
	const bytes = Uint8Array.from(atob(secret.slice(SECRET_PREFIX.length)), (c) => c.charCodeAt(0));
	const key = await crypto.subtle.importKey(
		"raw",
		bytes,
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = await crypto.subtle.sign(
		"HMAC",
		key,
		new TextEncoder().encode(`${id}.${timestamp}.${body}`),
	);
	return `v1,${toBase64(new Uint8Array(mac))}`;
}

/** What the receiver did: its status, or null when no answer came. Its body is never read. */
export interface Answered {
	ok: boolean;
	status: number | null;
}

export async function post(
	url: string,
	secret: string,
	id: string,
	body: string,
): Promise<Answered> {
	const timestamp = Math.floor(Date.now() / 1000);
	try {
		const response = await fetch(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"user-agent": "Gateweave-Guard-Webhooks/1",
				"webhook-id": id,
				"webhook-timestamp": String(timestamp),
				"webhook-signature": await sign(secret, id, timestamp, body),
			},
			body,
			// A redirect could lead anywhere, so it counts as a failure.
			redirect: "manual",
			signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
		});
		await response.body?.cancel();
		return { ok: response.ok, status: response.status };
	} catch {
		return { ok: false, status: null };
	}
}
