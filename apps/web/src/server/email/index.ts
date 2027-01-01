import { env } from "cloudflare:workers";
import { legalLinks } from "../legal";
import { limitRecipients } from "../rate-limit";
import { createMailer } from "./mailer";

const provider = createMailer(env.EMAIL, env.EMAIL_FROM || undefined);

/** For what a person asks for, such as sign-in mail. Undefined when email is not configured. */
const limited = limitRecipients(provider);
export const mailer = limited && { ...limited, notice: legalLinks()?.notice };

/** For what the hourly run sends: alerts, summaries and notices have an allowance of their own. */
export const noticeMailer = limitRecipients(provider, "notice-email");
