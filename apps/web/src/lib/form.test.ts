import { describe, expect, it } from "vitest";
import { formText } from "#/lib/form";

describe("formText", () => {
	it("reads text fields", () => {
		const form = new FormData();
		form.set("email", "ada@example.com");
		expect(formText(form, "email")).toBe("ada@example.com");
	});

	it("does not stringify a file or a missing field", () => {
		const form = new FormData();
		form.set("upload", new File(["x"], "x.txt"));
		expect(formText(form, "upload")).toBe("");
		expect(formText(form, "missing")).toBe("");
	});
});
