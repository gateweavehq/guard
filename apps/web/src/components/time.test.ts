import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

/**
 * A component that writes a time or a number in the reader's zone or language itself makes the
 * browser's first render differ from the server's, and React then throws the server's page away.
 * Times go through `time.tsx`; numbers name their language.
 */
const SOURCE = join(import.meta.dirname, "..");
const LEFT_TO_THE_READER =
	/\bformat(Relative|DateTime|ShortDate)\(|\.toLocale(Date|Time)?String\(\s*(undefined\b|\))|\.(Number|DateTime)Format\(\s*(undefined\b|\))/;

/** Those that may, and why. */
const MAY = {
	"components/time.tsx": "shows them",
	"lib/dates.ts": "makes them, for time.tsx",
	"routes/$workspace/connections.tsx": "only in a message after a scan someone starts",
};

it("keeps the reader's zone and language out of the other components", () => {
	const found = readdirSync(SOURCE, { recursive: true, encoding: "utf8" })
		// The browser also runs what `lib` holds, so its `.ts` files count too. The server's own code
		// (mails, logs) never reaches a page.
		.filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
		.filter((path) => !path.startsWith("server") && !path.startsWith("routeTree"))
		.filter((path) => LEFT_TO_THE_READER.test(readFileSync(join(SOURCE, path), "utf8")))
		.map((path) => relative("", path).replaceAll("\\", "/"));
	expect(found.sort()).toEqual(Object.keys(MAY));
});
