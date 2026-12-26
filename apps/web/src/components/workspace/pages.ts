import { Activity, Plug, Server, Settings, ShieldAlert, ShieldCheck } from "lucide-react";

/** The workspace's pages, in the menu's order. The search on Ctrl K offers the same ones. */
export const PAGES = [
	{ to: "/$workspace/findings", label: "Findings", icon: ShieldAlert },
	{ to: "/$workspace/protection", label: "Protection", icon: ShieldCheck },
	{ to: "/$workspace/traffic", label: "Traffic", icon: Activity },
	{ to: "/$workspace/connections", label: "Connections", icon: Plug },
	{ to: "/$workspace/settings", label: "Settings", icon: Settings },
] as const;

/** Shown only to the person who runs the server. */
export const SERVER_PAGE = { to: "/$workspace/server", label: "Server", icon: Server } as const;

/** The tabs of the Settings page, with other words people look for them by. */
export const SETTINGS_TABS = [
	{ to: "/$workspace/settings/members", label: "Members", words: ["people", "roles", "invite"] },
	{ to: "/$workspace/settings/notifications", label: "Notifications", words: ["email", "alerts"] },
	{ to: "/$workspace/settings/track", label: "Gateweave Track", words: ["issues", "connect"] },
	{ to: "/$workspace/settings/assistant", label: "AI assistant", words: ["mcp", "claude"] },
	{ to: "/$workspace/settings/workspace", label: "Workspace", words: ["name", "delete"] },
] as const;
