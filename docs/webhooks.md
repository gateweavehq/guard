# Webhooks

Guard can call an address of yours when a scan finds new critical or high findings, so that an agent
or a script can start on them. An owner or admin adds the address under **Settings, Notifications**.
The signing secret (`whsec_…`) is shown once. From the same place you can send a test, make a new
secret or remove the address.

Calls go out with the hourly run, so one can take up to an hour after "Scan now". The address must
start with `https://` and be a public host name. Redirects are not followed. Answer with a 2xx status
within 10 seconds, and do the work afterwards.

## What a call holds

```json
{
	"type": "finding.new",
	"timestamp": "2026-12-31T09:00:00.000Z",
	"data": {
		"workspace": { "id": "…", "slug": "acme" },
		"findings": [
			{
				"id": "…",
				"kind": "exposed_rdp_server",
				"severity": "critical",
				"title": "…",
				"subject": "host.example.com",
				"url": "https://guard.example.com/acme/findings"
			}
		]
	}
}
```

One call names at most 100 findings; more follow in the next. A test has `"type": "webhook.test"` and
no findings. `url` is left out when the server has no `BETTER_AUTH_URL`.

What the first scan of a new connection finds was already there, so it is not sent as new.

A call that does not get a 2xx answer is tried again after 1, 2, 4 and 8 hours and once more a day
after the first try, with the same `webhook-id` and body. Then Guard gives up and the page says so.
The same call can arrive twice, so keep the ids you have handled.

## Check the signature

The headers and the signature are those of [Standard Webhooks](https://www.standardwebhooks.com), the
same as Gateweave Track sends, so one receiver serves both:

| Header              | Value                                                      |
| ------------------- | ---------------------------------------------------------- |
| `webhook-id`        | The call's id, the same on every try                       |
| `webhook-timestamp` | When this try was sent, in seconds since 1970              |
| `webhook-signature` | `v1,` and the HMAC-SHA256 of `id.timestamp.body` in base64 |

The key of the HMAC is what follows `whsec_` in the secret, decoded from base64. Sign the body as the
bytes you received, before parsing it, compare in constant time and refuse an old timestamp:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function isFromGuard(headers, body, secret) {
	const id = headers["webhook-id"];
	const timestamp = headers["webhook-timestamp"];
	if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
	const key = Buffer.from(secret.slice("whsec_".length), "base64");
	const mac = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
	const expected = Buffer.from(`v1,${mac}`);
	const given = Buffer.from(headers["webhook-signature"] ?? "");
	return given.length === expected.length && timingSafeEqual(given, expected);
}
```
