import { randomBytes } from "node:crypto";
import { afterEach, beforeEach } from "vitest";
import { isSealer, sealerFor } from "../src/server/secrets";
import { secretsKeys } from "../src/server/secrets-key";
import { sourceKeyPlace } from "../src/server/track/key";
import { startWorld, type World } from "./connections-world";
import { serverFnUrl } from "./server-fn-url";
import { ACCOUNT_ID } from "./upstreams";

export const address = "https://track.test";
export const refused = "Track was not connected";

export let world: World;
export let id: string;
let observe: ((phase: "before" | "after") => Promise<void>) | undefined;
let demote: (() => Promise<void>) | undefined;

export function setObserve(next: typeof observe) {
	observe = next;
}
export function setDemote(next: typeof demote) {
	demote = next;
}
export function setWorld(next: World) {
	world = next;
}
export function setId(next: string) {
	id = next;
}

/** A fresh Guard, workspace and Cloudflare connection for each test. */
export function trackConnectHooks() {
	beforeEach(async () => {
		demote = undefined;
		observe = undefined;
		world = await startWorld({
			timeoutCapMs: 1000,
			beforeClaim: async () => {
				await demote?.();
			},
			sourceBatch: async (phase) => {
				await observe?.(phase);
			},
		});
		const token = "cf-test-token-abcdefghijklmn1234";
		world.upstream.addAccount(ACCOUNT_ID, token, []);
		id = (await world.connectCloudflare(ACCOUNT_ID, token, "Production")).connection.id;
	});
	afterEach(async () => {
		await world?.dispose();
	});
}

export async function rotationPrefix(current: string, old: string) {
	const keys = await secretsKeys({ SECRETS_KEY: current, SECRETS_KEY_PREVIOUS: old });
	return `secrets: primary=${keys.current?.id} previous=${keys.previous?.id}`;
}

// The browser sends Seroval's object representation to the built server function.
export async function post(name: string, fields: Record<string, string>, person = world.owner) {
	const data = { slug: world.slug, ...fields };
	const object = {
		t: 10,
		i: 1,
		p: { k: Object.keys(data), v: Object.values(data).map((s) => ({ t: 1, s })) },
		o: 0,
	};
	const body = { t: { t: 10, i: 0, p: { k: ["data"], v: [object] }, o: 0 }, f: 0, m: [] };
	const response = await world.guard.fetch(serverFnUrl(name), {
		method: "POST",
		headers: { ...person.headers, "x-tsr-serverFn": "true", accept: "application/json" },
		body: JSON.stringify(body),
	});
	return response.text();
}

export async function start(person = world.owner, connectionId = id) {
	const result = await post("startTrackConnect", { address, connectionId }, person);
	const href = result.match(/https:\/\/track\.test\/connect\/source\?[^"]+/)?.[0];
	if (!href) throw Error("No approval URL");
	const url = new URL(href);
	const state = url.searchParams.get("state");
	if (!state) throw Error("No state");
	return { url, state, code: world.upstream.track.approve(url) };
}

export function finish({ state, code }: { state: string; code: string }, person = world.owner) {
	return post("finishTrackConnect", { state, code }, person);
}

export function attempt(liveOnly = false) {
	return world.guard.db
		.prepare(
			"SELECT * FROM track_connect WHERE organization_id=? AND connection_id=? AND (?=0 OR status<>'saved')",
		)
		.bind(world.workspaceId, id, Number(liveOnly))
		.first<{ state_hash: string; verifier_sealed: string | null; undo_sealed: string | null }>();
}

export async function savedKey() {
	const saved = await world.guard.db
		.prepare(
			"SELECT s.key_sealed FROM track_source s JOIN connection c ON c.id=s.connection_id WHERE c.organization_id=? AND c.id=?",
		)
		.bind(world.workspaceId, id)
		.first<string>("key_sealed");
	const sealer = await sealerFor({ SECRETS_KEY: world.key }, world.workspaceId);
	if (!saved || !isSealer(sealer)) throw Error("Missing key");
	return sealer.open(sourceKeyPlace(id), saved);
}

export async function expire() {
	await world.guard.db
		.prepare("UPDATE track_connect SET expires_at=0 WHERE organization_id=? AND connection_id=?")
		.bind(world.workspaceId, id)
		.run();
}

export async function stalledSave(expired = true) {
	const a = await start();
	const entered = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	observe = async (phase) => {
		if (phase === "before") {
			entered.resolve();
			await resume.promise;
		}
	};
	const result = finish(a);
	await entered.promise;
	if (expired) await expire();
	return { resume: resume.resolve, result };
}

export async function startRotation() {
	await world.dispose();
	const old = randomBytes(32).toString("base64");
	const current = randomBytes(32).toString("base64");
	world = await startWorld({
		isolates: 3,
		settings: { SECRETS_KEY: current },
		isolateSettings: [{ SECRETS_KEY: old }, { SECRETS_KEY_PREVIOUS: old }, {}],
		sourceBatch: async (phase) => {
			await observe?.(phase);
		},
	});
	const token = "cf-test-token-abcdefghijklmn1234";
	world.upstream.addAccount(ACCOUNT_ID, token, []);
	id = (await world.connectCloudflare(ACCOUNT_ID, token, "Production")).connection.id;
	return { current, old };
}

export async function addJobs(count: number, deadline: number, lastTried: number | null) {
	const sealer = await sealerFor({ SECRETS_KEY: world.key }, world.workspaceId);
	if (!isSealer(sealer)) throw Error("Missing key");
	for (let n = 0; n < count; n++) {
		const hash = `job-${n}`;
		await world.guard.db
			.prepare(
				"INSERT INTO track_connect (organization_id,connection_id,user_id,address,name,state_hash,verifier_sealed,undo_sealed,undo_until,last_tried_at,status,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,'undoing',0)",
			)
			.bind(
				world.workspaceId,
				id,
				world.owner.userId,
				"https://unreachable.test",
				"Removed",
				hash,
				await sealer.seal(`track-verifier:${hash}`, "verifier"),
				await sealer.seal(`track-undo:${hash}`, hash),
				deadline,
				lastTried,
			)
			.run();
	}
}
