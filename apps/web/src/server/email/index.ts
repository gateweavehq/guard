import { env } from "cloudflare:workers";
import { createDb } from "../db";
import { mailFailed, mailWent } from "../jobs";
import { legalLinks } from "../legal";
import { limitRecipients } from "../rate-limit";
import { createMailer, type Mailer } from "./mailer";

const provider = createMailer(env.EMAIL, env.EMAIL_FROM || undefined);

/** For what a person asks for, such as sign-in mail. Undefined when email is not configured. */
const limited = limitRecipients(provider);
export const mailer = limited && { ...watched(limited), notice: legalLinks()?.notice };

/**
 * These mails are sent in the background, where a failure otherwise reaches nobody: it is kept for
 * `/health/jobs`. The hourly run counts its own.
 */
function watched(sender: Mailer): Mailer {
	const db = createDb(env.DB);
	return {
		async send(email) {
			try {
				const answer = await sender.send(email);
				if (answer !== "suppressed") await mailWent(db);
				return answer;
			} catch (error) {
				const code = error instanceof Error && "code" in error ? String(error.code) : "";
				if (!code.startsWith("E_RECIPIENT_")) await mailFailed(db);
				throw error;
			}
		},
	};
}

/** For what the hourly run sends: alerts, summaries and notices have an allowance of their own. */
export const noticeMailer = limitRecipients(provider, "notice-email");
