import { z } from "zod";
import type { ProtectionZoneView } from "../../lib/connection-schemas";
import { type Check, type CheckKey, checksOf } from "../../lib/protection";

// The `protection_summary` tool's answer: the Protection page's checks, said for an assistant.
// The page's words suit a person who sees them side by side; here each setting also has one state,
// and whatever Guard does not know is `unknown`, never `off`. Free of `cloudflare:workers` imports,
// like the tools.

const SETTING = {
	managed: "managed_rules",
	custom: "custom_rules",
	rate_limit: "rate_limiting_rules",
	bot: "bot_fight_mode",
	under_attack: "under_attack_mode",
} as const satisfies Record<CheckKey, string>;

const STATES = ["on", "off", "none", "unknown"] as const;
type State = (typeof STATES)[number];

const settingOutput = z.looseObject({
	setting: z.enum([
		"managed_rules",
		"custom_rules",
		"rate_limiting_rules",
		"bot_fight_mode",
		"under_attack_mode",
	]),
	state: z
		.enum(STATES)
		.describe(
			"on; off; none: nothing is set up, which for custom and rate limiting rules is a choice; unknown: Guard does not know, so do not read it as off.",
		),
	summary: z.string(),
	rules: z
		.looseObject({ total: z.number(), enabled: z.number() })
		.optional()
		.describe("For custom and rate limiting rules: how many there are and how many are on."),
	differsFromAdvice: z.boolean(),
	advice: z.string().describe("Why the setting matters, and what Guard advises."),
	why: z.string().optional().describe("For an unknown state: why, and what would help."),
});

export const protectionZoneOutput = z.looseObject({
	connection: z.looseObject({ id: z.string(), name: z.string() }),
	zoneId: z.string(),
	name: z.string(),
	plan: z.string().nullable(),
	readAt: z
		.string()
		.nullable()
		.describe("When Guard last read this zone's protection, ISO 8601; null until a scan has."),
	differsFromAdvice: z
		.array(z.string())
		.describe("The settings that are worth a look, as the Protection page marks them."),
	settings: z.array(settingOutput),
});

/** Whether Cloudflare gave a value to judge. A 404 for the security level or bot setting gives none. */
function known(zone: ProtectionZoneView, key: CheckKey): boolean {
	switch (key) {
		case "managed":
			return zone.managed.state === "ok" || zone.managed.state === "none";
		case "custom":
			return zone.custom.state === "ok" || zone.custom.state === "none";
		case "rate_limit":
			return zone.rateLimit.state === "ok" || zone.rateLimit.state === "none";
		case "bot":
			return zone.bot.state === "ok" && zone.bot.value.fightMode !== null;
		case "under_attack":
			return zone.securityLevel.state === "ok" && zone.securityLevel.value.level !== "";
	}
}

function rulesOf(zone: ProtectionZoneView, key: CheckKey) {
	const part = key === "custom" ? zone.custom : key === "rate_limit" ? zone.rateLimit : null;
	return part?.state === "ok" ? part.value : null;
}

function stateOf(zone: ProtectionZoneView, check: Check): State {
	switch (check.key) {
		case "custom":
		case "rate_limit": {
			const rules = rulesOf(zone, check.key);
			if (!rules || rules.total === 0) return "none";
			return rules.enabled > 0 ? "on" : "off";
		}
		case "bot":
			return zone.bot.state === "ok" && zone.bot.value.fightMode ? "on" : "off";
		case "under_attack":
			return zone.securityLevel.state === "ok" && zone.securityLevel.value.level === "under_attack"
				? "on"
				: "off";
		case "managed":
			// Neutral is a zone with no deployment whose plan does not say what Cloudflare deploys.
			return check.status === "good" ? "on" : check.status === "look" ? "off" : "unknown";
	}
}

export function protectionZoneOf(zone: ProtectionZoneView): z.infer<typeof protectionZoneOutput> {
	const settings = checksOf(zone).map((check): z.infer<typeof settingOutput> => {
		const rules = rulesOf(zone, check.key);
		const state = known(zone, check.key) ? stateOf(zone, check) : "unknown";
		const unknown = state === "unknown";
		return {
			setting: SETTING[check.key],
			state,
			summary:
				unknown && check.status !== "unreadable" && check.status !== "unread"
					? "Unknown"
					: check.headline,
			...(rules && { rules: { total: rules.total, enabled: rules.enabled } }),
			differsFromAdvice: !unknown && check.status === "look",
			advice: check.why,
			...(unknown && { why: check.problem ?? "Cloudflare did not say." }),
		};
	});
	return {
		connection: { id: zone.connectionId, name: zone.connectionName },
		zoneId: zone.zoneId,
		name: zone.name,
		plan: zone.plan,
		readAt: zone.readAt === null ? null : new Date(zone.readAt).toISOString(),
		differsFromAdvice: settings.filter((one) => one.differsFromAdvice).map((one) => one.setting),
		settings,
	};
}
