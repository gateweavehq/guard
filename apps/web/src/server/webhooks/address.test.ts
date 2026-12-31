import { describe, expect, it } from "vitest";
import { MAX_ADDRESS, refusedAddress } from "./address";

describe("refusedAddress", () => {
	it("takes an https address with a public name", () => {
		for (const url of ["https://hooks.example.com/guard", "https://hooks.example.com:8443/a?b=1"]) {
			expect(refusedAddress(url, "https://guard.test"), url).toBeNull();
		}
	});

	it("refuses anything private, local, not https or with a login", () => {
		for (const url of [
			"http://hooks.example.com/",
			"ftp://hooks.example.com/",
			"not an address",
			"https://user:pass@hooks.example.com/",
			"https://localhost/",
			"https://app.localhost/",
			"https://intranet/",
			"https://printer.local./",
			"https://db.internal/",
			"https://box.home.arpa/",
			"https://127.0.0.1/",
			"https://2130706433/",
			"https://0x7f.1/",
			"https://10.0.0.8/",
			"https://169.254.169.254/latest",
			"https://93.184.216.34/",
			"https://[::1]/",
			"https://[fd00::1]/",
			"https://[::ffff:127.0.0.1]/",
			"https://GUARD.test./hook",
			`https://hooks.example.com/${"a".repeat(MAX_ADDRESS)}`,
		]) {
			expect(refusedAddress(url, "https://guard.test"), url.slice(0, 60)).toEqual(
				expect.any(String),
			);
		}
	});
});
