import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMAIL_FROM, type SentEmail, startGuard } from "./guard-worker";

// Password reset and invitations by email, against the built Worker with email configured.

const origin = "https://guard.test";

let guard: Awaited<ReturnType<typeof startGuard>>;

beforeAll(async () => {
	guard = await startGuard(origin);
});

afterAll(async () => {
	await guard?.dispose();
});

/** Calls Better Auth as the app's own pages do, each test from its own client address. */
function authApi(path: string, init: { client: string; cookie?: string; body?: object }) {
	return guard.fetch(`${origin}/api/auth${path}`, {
		method: init.body ? "POST" : "GET",
		headers: {
			origin,
			"cf-connecting-ip": init.client,
			...(init.body && { "content-type": "application/json" }),
			...(init.cookie && { cookie: init.cookie }),
		},
		body: init.body && JSON.stringify(init.body),
	});
}

function cookieOf(response: Response) {
	return response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
}

async function signUp(client: string, name: string, email: string, password: string) {
	const response = await authApi("/sign-up/email", { client, body: { name, email, password } });
	expect(response.status).toBe(200);
	return cookieOf(response);
}

/** Email is sent after the response, so wait for it to arrive. */
async function emailTo(address: string, subject: string): Promise<SentEmail> {
	for (let attempt = 0; attempt < 100; attempt++) {
		const email = (await guard.emails()).find(
			(sent) => sent.to === address && sent.subject === subject,
		);
		if (email) return email;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`No email to ${address} about "${subject}"`);
}

async function emailsTo(address: string) {
	return (await guard.emails()).filter((sent) => sent.to === address);
}

describe("password reset", () => {
	const client = "203.0.113.10";

	it("emails a link that sets a new password and signs out everywhere", async () => {
		const oldSession = await signUp(client, "Sam Ortiz", "sam@example.com", "the-old-password");

		// Someone without an account gets the same answer, and no email.
		for (const email of ["nobody@example.com", "sam@example.com"]) {
			const response = await authApi("/request-password-reset", {
				client,
				body: { email, redirectTo: "/reset-password" },
			});
			expect(response.status).toBe(200);
		}

		const email = await emailTo("sam@example.com", "Reset your Gateweave Guard password");
		expect(email.from).toEqual(EMAIL_FROM);
		expect(email.text).not.toContain("/api/auth/reset-password/");
		const link = /https:\/\/guard\.test\/reset-password#\S+/.exec(email.text)?.[0];
		if (!link) throw new Error(`No reset link in: ${email.text}`);
		expect(email.html).toContain(link.replaceAll("&", "&amp;"));
		expect(await emailsTo("nobody@example.com")).toEqual([]);

		// The token is in the fragment, which no request carries; the page hands it to the reset call.
		const page = new URL(link);
		expect(page.pathname).toBe("/reset-password");
		const token = page.hash.slice(1);
		if (!token) throw new Error(`No token in ${page.href}`);

		const identifier = `reset-password:${token}`;
		const hash = createHash("sha256").update(identifier).digest("base64url");
		const stored = await guard.db
			.prepare("SELECT identifier FROM verification WHERE identifier = ?")
			.bind(hash)
			.first<{ identifier: string }>();
		expect(stored?.identifier).toBe(hash);
		expect(stored?.identifier).not.toContain(token);

		const reset = await authApi("/reset-password", {
			client,
			body: { token, newPassword: "the-new-password" },
		});
		expect(reset.status).toBe(200);

		const session = await authApi("/get-session", { client, cookie: oldSession });
		expect(await session.json()).toBeNull();
		const withNew = await authApi("/sign-in/email", {
			client: "203.0.113.11",
			body: { email: "sam@example.com", password: "the-new-password" },
		});
		expect(withNew.status).toBe(200);
		const withOld = await authApi("/sign-in/email", {
			client: "203.0.113.11",
			body: { email: "sam@example.com", password: "the-old-password" },
		});
		expect(withOld.status).toBe(401);

		// A link works once.
		const again = await authApi("/reset-password", {
			client,
			body: { token, newPassword: "another-password" },
		});
		expect(again.status).toBe(400);
		expect(guard.outbound).toEqual([]);
	});
});

describe("invitations", () => {
	const client = "203.0.113.20";

	it("are emailed only by people who verified their own address", async () => {
		const cookie = await signUp(client, "Maya Chen", "maya@example.com", "a-long-test-password");
		const created = await authApi("/organization/create", {
			client,
			cookie,
			body: { name: "Acme & <Co>", slug: "acme" },
		});
		expect(created.status).toBe(200);
		const { id: organizationId } = (await created.json()) as { id: string };

		async function invite(email: string) {
			const response = await authApi("/organization/invite-member", {
				client,
				cookie,
				body: { email, role: "member", organizationId },
			});
			expect(response.status).toBe(200);
			return ((await response.json()) as { id: string }).id;
		}

		// Anyone can sign up with any address, so an unverified inviter shares the link instead.
		await invite("lena@example.com");

		await guard.db
			.prepare("UPDATE user SET email_verified = 1 WHERE email = ?")
			.bind("maya@example.com")
			.run();
		const invitationId = await invite("diego@example.com");

		const email = await emailTo(
			"diego@example.com",
			"Maya Chen invited you to Acme & <Co> on Gateweave Guard",
		);
		expect(email.from).toEqual(EMAIL_FROM);
		const link = `${origin}/invite#${invitationId}`;
		expect(email.text).toContain(link);
		expect(email.text).toContain("maya@example.com");
		expect(email.html).toContain(`href="${link}"`);
		expect(email.html).toContain("Acme &amp; &lt;Co&gt;");
		expect(email.html).not.toContain("<Co>");
		expect(await emailsTo("lena@example.com")).toEqual([]);
		expect(guard.outbound).toEqual([]);

		const legacy = await guard.fetch(`${origin}/invite/${encodeURIComponent(invitationId)}`);
		expect(legacy.status).toBe(200);
		const html = await legacy.text();
		expect(html).toContain("diego@example.com");
		expect(html).toContain("Create an account");
	});
});

describe("email verification", () => {
	const client = "203.0.113.30";

	it("is required to accept an invitation, and the emailed link provides it", async () => {
		const owner = await signUp(client, "Ana Silva", "ana@example.com", "a-long-test-password");
		await guard.db
			.prepare("UPDATE user SET email_verified = 1 WHERE email = ?")
			.bind("ana@example.com")
			.run();
		const created = await authApi("/organization/create", {
			client,
			cookie: owner,
			body: { name: "Globex", slug: "globex" },
		});
		const { id: organizationId } = (await created.json()) as { id: string };
		const invited = await authApi("/organization/invite-member", {
			client,
			cookie: owner,
			body: { email: "ravi@example.com", role: "member", organizationId },
		});
		const { id: invitationId } = (await invited.json()) as { id: string };

		// Signing up under the invited address is not enough: anyone could type it.
		const signedUp = await authApi("/sign-up/email", {
			client,
			body: {
				name: "Ravi Patel",
				email: "ravi@example.com",
				password: "a-long-test-password",
				callbackURL: "/invite",
			},
		});
		const ravi = cookieOf(signedUp);
		const refused = await authApi("/organization/accept-invitation", {
			client,
			cookie: ravi,
			body: { invitationId },
		});
		expect(refused.status).toBe(403);

		const email = await emailTo("ravi@example.com", "Verify your email for Gateweave Guard");
		const link = /https:\/\/guard\.test\/verify-email\?\S+/.exec(email.text)?.[0];
		if (!link) throw new Error(`No verification link in: ${email.text}`);

		const page = new URL(link);
		expect(page.searchParams.get("callbackURL")).toBe("/invite");

		const confirmed = await authApi("/confirm-address", {
			client,
			cookie: ravi,
			body: { token: page.hash.slice(1) },
		});
		expect(confirmed.status).toBe(200);

		const accepted = await authApi("/organization/accept-invitation", {
			client,
			cookie: ravi,
			body: { invitationId },
		});
		expect(accepted.status).toBe(200);
		expect(guard.outbound).toEqual([]);
	});
});

describe("the invitation emails one person sends in a day", () => {
	it("counts each email, sent again or for a workspace since deleted", async () => {
		const cookie = await signUp(
			"203.0.113.60",
			"Noa Berg",
			"noa@example.com",
			"a-long-test-password",
		);
		await guard.db
			.prepare("UPDATE user SET email_verified = 1 WHERE email = ?")
			.bind("noa@example.com")
			.run();

		let calls = 0;
		// A new client address before the per-client limit of the route is reached.
		const post = (path: string, body: object) =>
			authApi(path, { client: `198.51.100.${1 + Math.floor(calls++ / 8)}`, cookie, body });
		async function workspace(slug: string) {
			const response = await post("/organization/create", { name: slug, slug });
			expect(response.status).toBe(200);
			return ((await response.json()) as { id: string }).id;
		}
		async function invite(organizationId: string, email: string, resend = false) {
			const body = { email, role: "member", organizationId, resend };
			expect((await post("/organization/invite-member", body)).status).toBe(200);
		}

		// A hundred emails from twenty invitations, so that no address gets more than it may.
		const first = await workspace("first-one");
		for (let n = 0; n < 100; n++) {
			await invite(first, `guest${n % 20}@limit.test`, n >= 20);
		}
		expect((await post("/organization/delete", { organizationId: first })).status).toBe(200);
		await invite(await workspace("second-one"), "one-more@limit.test");

		for (let attempt = 0; attempt < 100; attempt++) {
			if (guard.logs.some((log) => log.message.includes("daily limit reached"))) break;
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		expect(guard.logs.some((log) => log.message.includes("daily limit reached"))).toBe(true);
		expect(await emailsTo("one-more@limit.test")).toEqual([]);
	}, 120_000);
});

describe("names that go into invitation emails", () => {
	const client = "203.0.113.70";

	it("cannot be given a web address, when made or renamed", async () => {
		const refusedSignUp = await authApi("/sign-up/email", {
			client,
			body: {
				name: "see www.one.example",
				email: "ida@example.com",
				password: "a-long-test-password",
			},
		});
		expect(refusedSignUp.status).toBe(400);
		expect(await refusedSignUp.json()).toMatchObject({
			message: "A name cannot contain a web address.",
		});

		const cookie = await signUp(client, "Ida Lund", "ida@example.com", "a-long-test-password");
		const post = (path: string, body: object) => authApi(path, { client, cookie, body });
		const renamed = await post("/update-user", { name: "https://one.example" });
		expect(renamed.status).toBe(400);

		const refused = await post("/organization/create", { name: "one.example/a", slug: "ida-one" });
		expect(refused.status).toBe(400);
		expect(await refused.json()).toMatchObject({
			message: "A workspace name cannot contain a web address.",
		});

		const created = await post("/organization/create", { name: "Ida Inc. St. Ives", slug: "ida" });
		expect(created.status).toBe(200);
		const { id: organizationId } = (await created.json()) as { id: string };
		const update = await post("/organization/update", {
			organizationId,
			data: { name: "www.one.example" },
		});
		expect(update.status).toBe(400);
		// A name stored before this rule stays, and the rest of the workspace can still change.
		await guard.db
			.prepare("UPDATE organization SET name = 'one.example' WHERE id = ?")
			.bind(organizationId)
			.run();
		const moved = await post("/organization/update", { organizationId, data: { slug: "ida-two" } });
		expect(moved.status).toBe(200);
	});
});

describe("limits", () => {
	it("caps the emails one address gets, however many clients ask for them", async () => {
		// Signing up sends the first one, to verify the address.
		await signUp("203.0.113.40", "Kai Novak", "kai@example.com", "a-long-test-password");
		// Each reset comes from another client, so no per-client limit gets in the way.
		for (let n = 1; n <= 5; n++) {
			const response = await authApi("/request-password-reset", {
				client: `203.0.113.${40 + n}`,
				body: { email: "kai@example.com", redirectTo: "/reset-password" },
			});
			expect(response.status).toBe(200);
		}

		// Five go out at once (EMAILS_PER_RECIPIENT); the sixth is dropped.
		for (let attempt = 0; attempt < 100; attempt++) {
			const dropped = guard.logs.some((log) => log.message.startsWith("email: not sent"));
			if (dropped && (await emailsTo("kai@example.com")).length === 5) break;
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		expect(await emailsTo("kai@example.com")).toHaveLength(5);
		expect(guard.logs.filter((log) => log.message.startsWith("email: not sent"))).toHaveLength(1);
		expect(guard.logs.filter((log) => log.message.startsWith("rate limit:"))).toEqual([]);
	});
});
