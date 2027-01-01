import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** One row per scheduled job: when it last ran and whether it worked (server/jobs.ts). */
export const jobRun = sqliteTable("job_run", {
	name: text("name").primaryKey(),
	finishedAt: integer("finished_at").notNull(),
	ok: integer("ok").notNull().default(1),
});
