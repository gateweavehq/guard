/** The longest address a workspace may give. */
export const MAX_ADDRESS = 2048;

/** Names that are only ever this machine or a private network. */
const PRIVATE_NAMES = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home\.arpa)$/;

/**
 * Why Guard does not call this address, or null when it may. It asks for https and a public name:
 * no IP address of any kind, no name of a private network, no user name or password, and not Guard
 * itself. The URL parser writes every spelling of an IPv4 address (`2130706433`, `0x7f.1`) as four
 * numbers, so the check of the parsed name catches them. Asked when the address is saved and again
 * before every call. A public name that resolves to a private address is not seen here: a Worker's
 * `fetch` reaches no private network (`global_fetch_strictly_public`).
 */
export function refusedAddress(address: string, origin?: string): string | null {
	const url = address.length <= MAX_ADDRESS ? URL.parse(address) : null;
	if (!url) return "That isn't an address.";
	if (url.protocol !== "https:") return "The address must start with https://.";
	if (url.username || url.password) return "Leave the user name and password out of the address.";
	const host = url.hostname.replace(/\.+$/, "");
	if (
		host.startsWith("[") ||
		/^\d+\.\d+\.\d+\.\d+$/.test(host) ||
		!host.includes(".") ||
		PRIVATE_NAMES.test(host)
	) {
		return "The address must be a public host name, not an IP address or a local name.";
	}
	if (origin && host === new URL(origin).hostname.replace(/\.+$/, "")) {
		return "The address can't be Guard itself.";
	}
	return null;
}
