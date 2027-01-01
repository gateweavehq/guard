// Cloudflare gives a country as its two-letter code. The page is English, as in dates.ts.
const regions = new Intl.DisplayNames("en", { type: "region" });

/** "Germany" for "DE"; what is no country code, such as Cloudflare's "T1" for Tor, stays as it is. */
export function countryName(code: string): string {
	return /^[A-Z]{2}$/.test(code) && code !== "XX" ? (regions.of(code) ?? code) : code;
}
