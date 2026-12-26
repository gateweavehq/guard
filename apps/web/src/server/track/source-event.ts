import * as v from "valibot";
import type { FindingSeverity } from "../db/connections-schema";

export type SignalState = "open" | "cleared" | "dismissed";
interface Facts {
	fingerprint: string;
	title: string;
	subject: string;
	kind: string;
	fixedVersion: string | null;
	severity: FindingSeverity;
}

function cut(text: string, length: number) {
	// Track counts UTF-16 code units. Keep both halves of a character together.
	return text.slice(0, length).replace(/[\uD800-\uDBFF]$/u, "");
}

const encoder = new TextEncoder();
export function eventBody(facts: Facts, state: SignalState, sentAt: number, url: string) {
	const event = {
		key: facts.fingerprint,
		state,
		sentAt: new Date(sentAt).toISOString(),
		severity: facts.severity === "moderate" ? "medium" : facts.severity,
		title: cut(facts.title, 512),
		type: cut(facts.kind, 200) || undefined,
		subject: cut(facts.subject, 200) || undefined,
		body: cut(
			[facts.subject, facts.kind, facts.fixedVersion && `Fixed in ${facts.fixedVersion}`]
				.filter(Boolean)
				.join("\n"),
			4000,
		),
		url,
	};
	const fits = () => encoder.encode(JSON.stringify(event)).length <= 16384;
	if (!fits()) {
		const original = event.body;
		let low = 0;
		let high = original.length;
		while (low < high) {
			const mid = Math.ceil((low + high) / 2);
			event.body = cut(original, mid);
			if (fits()) low = mid;
			else high = mid - 1;
		}
		event.body = cut(original, low);
		if (!fits()) event.type = undefined;
		if (!fits()) event.subject = undefined;
	}
	return fits() ? JSON.stringify(event) : null;
}

const answerSchema = v.object({
	state: v.picklist(["open", "cleared", "dismissed"]),
	filed: v.boolean(),
	issue: v.nullable(
		v.object({
			key: v.pipe(v.string(), v.minLength(1)),
			url: v.pipe(v.string(), v.trim(), v.url()),
		}),
	),
});

type Reply =
	| { status: "200" | "foreign_link"; issue: { key: string; url: string } | null }
	| { status: "429" | "503"; delay: number }
	| { status: string; issue?: undefined; delay?: undefined };

/** Track's own limits reset within a day, so a longer wait is a mistake, not a limit. */
const LONGEST_WAIT = 86_400_000;

export async function postEvent(
	address: string,
	key: string,
	body: string,
	fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<Reply> {
	try {
		const response = await fetcher(`${address}/api/events`, {
			method: "POST",
			redirect: "manual",
			signal: AbortSignal.timeout(10_000),
			headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
			body,
		});
		if (response.status === 429 || response.status === 503) {
			const seconds = Number(response.headers.get("Retry-After"));
			const delay =
				Number.isSafeInteger(seconds) && seconds > 0
					? Math.min(seconds * 1000, LONGEST_WAIT)
					: undefined;
			if (response.status === 429) return { status: "429", delay: delay ?? 60_000 };
			if (delay !== undefined) return { status: "503", delay };
		}
		if (response.status !== 200) return { status: String(response.status) };
		const answer = v.safeParse(answerSchema, await response.json());
		if (!answer.success) return { status: "invalid_response" };
		if (answer.output.issue) {
			// Track applied the event, so the state is confirmed either way. A link elsewhere than the
			// address the admin gave is not shown: Guard links only to the Track it was told of.
			const url = new URL(answer.output.issue.url);
			if (url.origin !== address || url.username || url.password)
				return { status: "foreign_link", issue: null };
		}
		return { status: "200", issue: answer.output.issue };
	} catch {
		return { status: "unreachable" };
	}
}
