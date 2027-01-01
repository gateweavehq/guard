import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organization } from "./auth-schema";

/**
 * The one address a workspace has Guard call about new serious findings (server/webhooks). The
 * signing secret is sealed like a connection's token (`secrets.ts`) and shown only when it is made.
 */
export const findingWebhook = sqliteTable("finding_webhook", {
	organizationId: text("organization_id")
		.primaryKey()
		.references(() => organization.id, { onDelete: "cascade" }),
	url: text("url").notNull(),
	secretSealed: text("secret_sealed").notNull(),
	/** Findings raised before this were never this address's news. */
	createdAt: integer("created_at").notNull(),
	/** When a call to this address was first given up; cleared by one that arrives. */
	gaveUpAt: integer("gave_up_at"),
	/** When the workspace's owners were mailed about it. */
	ownersToldAt: integer("owners_told_at"),
});

export const DELIVERY_STATUSES = ["pending", "delivered", "failed"] as const;

/**
 * One call and what became of it: written in the same batch that marks its findings told, so a
 * finding goes into one call and a call is not lost. Removing the address removes its calls.
 */
export const webhookDelivery = sqliteTable(
	"webhook_delivery",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => findingWebhook.organizationId, { onDelete: "cascade" }),
		/** The findings the call names, as the JSON array it sends. */
		findings: text("findings").notNull(),
		status: text("status", { enum: DELIVERY_STATUSES }).notNull(),
		attempts: integer("attempts").notNull(),
		nextAttemptAt: integer("next_attempt_at").notNull(),
		responseStatus: integer("response_status"),
		createdAt: integer("created_at").notNull(),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [
		index("webhook_delivery_due_idx").on(table.status, table.nextAttemptAt),
		index("webhook_delivery_workspace_idx").on(table.organizationId, table.createdAt),
		check("webhook_delivery_status", sql`${table.status} IN ('pending', 'delivered', 'failed')`),
	],
);
