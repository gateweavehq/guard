import * as v from "valibot";
import { expect, it } from "vitest";
import { ConnectionAction, FindingAction } from "./connection-input";
import { NotificationChange } from "./notification-input";
import { signUpEntry, signUpNote } from "./sign-up-allow-input";
import { TrackAction } from "./track-input";

const cases = [
	[
		ConnectionAction,
		[
			null,
			[],
			{},
			{ action: "remove" },
			{ action: "scan", id: "" },
			{ action: "scan", id: "x".repeat(65) },
			{ action: "scan", id: "one", extra: true },
			{ action: "credential-impact", id: "id", enabled: true, extra: 1, more: 2 },
			{ action: "credential-impact", id: "id", enabled: "true" },
			{ action: "connect-github", repository: " a ", token: "short" },
			{ action: "connect-cloudflare", accountId: "bad" },
			{ action: "connect-github", repository: " a ", token: "a".repeat(20), name: " " },
		],
	],
	[
		FindingAction,
		[
			{},
			{ action: "dismiss", id: "id", reason: " " },
			{ action: "seen" },
			...[null, -1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1].map((at) => ({ action: "seen", at })),
		],
	],
	[
		TrackAction,
		[
			{},
			{ action: "save", address: " " },
			{
				action: "save",
				address: " here ",
				workspace: "here",
				team: "abc",
				fixLabel: " ",
				key: " ",
			},
			{ action: "save", address: "here", workspace: "here", team: "abc" },
			{ action: "source", connectionId: "id", key: "short" },
		],
	],
	[NotificationChange, [{}, null, { alertEmail: null }, { digestEmail: false }]],
	[signUpEntry, [null, "@Example.COM", "a..b@example.com", "ada@example.com"]],
	[signUpNote, [undefined, " ", "x".repeat(201)]],
] as const;

it("preserves normalized actions and the first error shown to API clients", () => {
	expect(
		cases.map(([schema, inputs]) =>
			inputs.map((input) => {
				const parsed = v.safeParse(schema, input);
				return parsed.success ? parsed.output : parsed.issues[0]?.message;
			}),
		),
	).toMatchInlineSnapshot(`
   [
     [
       "Invalid input: expected object, received null",
       "Invalid input: expected object, received array",
       "Invalid discriminator value. Expected 'connect-cloudflare' | 'connect-github' | 'replace-token' | 'credential-impact' | 'scan' | 'remove'",
       "Invalid input: expected string, received undefined",
       "Too small: expected string to have >=1 characters",
       "Too big: expected string to have <=64 characters",
       {
         "action": "scan",
         "id": "one",
       },
       "Unrecognized keys: "extra", "more"",
       "Invalid input: expected boolean, received string",
       "That doesn't look like a token: 20 to 400 characters, no spaces.",
       "A Cloudflare account id is 32 characters, digits and the letters a to f.",
       {
         "action": "connect-github",
         "name": undefined,
         "repository": "a",
         "token": "aaaaaaaaaaaaaaaaaaaa",
       },
     ],
     [
       "Invalid discriminator value. Expected 'dismiss' | 'undismiss' | 'seen' | 'file' | 'ask-fix'",
       "Say why.",
       {
         "action": "seen",
       },
       "Invalid input: expected number, received null",
       "Too small: expected number to be >=0",
       {
         "action": "seen",
         "at": 0,
       },
       "Invalid input: expected int, received number",
       "Too big: expected int to be <=9007199254740991",
     ],
     [
       "Invalid discriminator value. Expected 'save' | 'remove' | 'source'",
       "Say where Track is.",
       {
         "action": "save",
         "address": "here",
         "fixLabel": undefined,
         "key": undefined,
         "team": "ABC",
         "workspace": "here",
       },
       {
         "action": "save",
         "address": "here",
         "team": "ABC",
         "workspace": "here",
       },
       "Too small: expected string to have exactly 47 characters",
     ],
     [
       "That isn't a change we know.",
       "Invalid input: expected object, received null",
       "Invalid input: expected boolean, received null",
       {
         "digestEmail": false,
       },
     ],
     [
       "Enter an email address such as ada@example.com, or a domain such as @example.com.",
       "@example.com",
       "Enter an email address such as ada@example.com, or a domain such as @example.com.",
       "ada@example.com",
     ],
     [
       null,
       null,
       "Keep the note to 200 characters.",
     ],
   ]
 `);
});
