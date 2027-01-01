CREATE TABLE `job_run` (
	`name` text PRIMARY KEY NOT NULL,
	`finished_at` integer NOT NULL,
	`ok` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE `finding_webhook` ADD `gave_up_at` integer;--> statement-breakpoint
ALTER TABLE `finding_webhook` ADD `owners_told_at` integer;--> statement-breakpoint
-- The jobs start as of now, so that none is late before its first run.
INSERT INTO `job_run` (`name`, `finished_at`) VALUES
	('scans', unixepoch() * 1000),
	('credential-impacts', unixepoch() * 1000),
	('reports', unixepoch() * 1000),
	('notifications', unixepoch() * 1000),
	('webhooks', unixepoch() * 1000),
	('prune', unixepoch() * 1000),
	('secrets', unixepoch() * 1000),
	('track-cleanup', unixepoch() * 1000);
