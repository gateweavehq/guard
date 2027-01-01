import { describe, expect, it } from "vitest";
import {
	accountDeletedEmail,
	invitationEmail,
	passwordChangedEmail,
	passwordResetEmail,
	passwordTriesSpentEmail,
	verificationEmail,
} from "./templates";

const DAY = 24 * 60 * 60 * 1000;

describe.each([passwordChangedEmail, passwordTriesSpentEmail, accountDeletedEmail])(
	"account notices",
	(makeMessage) => {
		it("gives the server's contact page in both formats only when configured", () => {
			const account = { email: "reader@example.test" };
			const url = "https://legal.test/notice?from=guard&lang=en";
			const message = makeMessage(account, url);
			expect(message.text).toContain(`Contact the server operator: ${url}`);
			expect(message.html).toContain('href="https://legal.test/notice?from=guard&amp;lang=en"');
			expect(message.html).toContain(">Contact the server operator</a>");
			const plain = makeMessage(account);
			expect(plain.text).toContain("whoever runs this server");
			expect(plain.html).not.toContain("href=");
		});
	},
);

describe("invitationEmail", () => {
	const now = Date.UTC(2026, 9, 28);
	const base = {
		inviter: { name: "Maya Chen", email: "maya@example.com" },
		workspace: "Acme",
		url: "https://guard.example.com/invite/abc?x=1&y=2",
		expiresAt: now + 7 * DAY,
		now,
	};

	it("says who invited whom to what, and links to the invitation", () => {
		const email = invitationEmail(base);
		expect(email.subject).toBe("Maya Chen invited you to Acme on Gateweave Guard");
		expect(email.text).toContain("Maya Chen (maya@example.com)");
		expect(email.text).toContain(base.url);
		expect(email.text).toContain("expires in 7 days");
		expect(email.html).toContain('href="https://guard.example.com/invite/abc?x=1&amp;y=2"');
	});

	it("escapes names in HTML and keeps them to one short line", () => {
		const email = invitationEmail({
			...base,
			inviter: { name: "Mallory\r\nBcc: everyone", email: "m@example.com" },
			workspace: `<img src=x onerror=alert(1)> ${"very ".repeat(30)}long`,
		});
		expect(email.subject).not.toMatch(/[\r\n]/);
		expect(email.subject).toContain("Mallory Bcc: everyone invited you to");
		expect(email.subject).toContain("…");
		expect(email.html).not.toContain("<img");
		expect(email.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
	});

	it("shows a name that holds a web address without making a link of it", () => {
		const email = invitationEmail({
			...base,
			inviter: { name: "see https://one.example/a", email: "m@example.com" },
			workspace: "www.two.example",
		});
		const written = `${email.subject}\n${email.text}\n${email.html}`;
		expect(written).not.toContain("https://one.example");
		expect(written).not.toContain("one.example");
		expect(written).not.toContain("www.two");
		expect(written).not.toContain("two.example");
		expect(email.subject).toContain("www\u2024two\u2024example");
		expect(email.text).toContain(base.url);
	});

	it("counts down to a day, never zero", () => {
		const email = invitationEmail({ ...base, expiresAt: now + 3 * 60 * 60 * 1000 });
		expect(email.text).toContain("expires in 1 day.");
	});
});

describe("passwordResetEmail", () => {
	it("links to the reset and says what happens", () => {
		const url = "https://guard.example.com/api/auth/reset-password/token?callbackURL=%2Freset";
		const email = passwordResetEmail({ url });
		expect(email.subject).toBe("Reset your Gateweave Guard password");
		expect(email.text).toContain(url);
		expect(email.text).toContain("signs you out on every device");
		expect(email.html).toContain(`href="${url}"`);
	});
});

describe("passwordTriesSpentEmail", () => {
	it("names the account, says it is refused for now and what to do, and links nowhere", () => {
		const email = passwordTriesSpentEmail({ email: "ada@example.com" });
		expect(email.subject).toBe("Too many tries at your Gateweave Guard password");
		expect(email.text).toContain("ada@example.com");
		expect(email.text).toContain("even if it is the right one");
		expect(email.text).toContain("Sign out everywhere");
		// Someone who reads this may be under attack, and a link would teach them to follow one.
		expect(email.text).not.toContain("http");
		expect(email.html).not.toContain("href");
	});
});

describe("verificationEmail", () => {
	it("links to the verification and says how long it works", () => {
		const url = "https://guard.example.com/verify-email?callbackURL=%2Finvite#t";
		const email = verificationEmail({ url });
		expect(email.subject).toBe("Verify your email for Gateweave Guard");
		expect(email.text).toContain(url);
		expect(email.text).toContain("24 hours");
		expect(email.html).toContain(`href="${url.replaceAll("&", "&amp;")}"`);
	});
});
