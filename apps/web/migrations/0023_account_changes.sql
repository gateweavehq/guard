CREATE TABLE `account_change` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`kind` text NOT NULL,
	`action` text NOT NULL,
	`product` text NOT NULL,
	`resource_type` text NOT NULL,
	`resource_id` text,
	`zone_id` text,
	`actor_type` text,
	`actor_context` text,
	`token_id` text,
	`happened_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_change_entry_idx` ON `account_change` (`connection_id`,`entry_id`);--> statement-breakpoint
CREATE INDEX `account_change_time_idx` ON `account_change` (`connection_id`,`happened_at`);--> statement-breakpoint
CREATE INDEX `account_change_age_idx` ON `account_change` (`happened_at`);--> statement-breakpoint
CREATE TABLE `account_change_count` (
	`connection_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`product` text NOT NULL,
	`day` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`connection_id`, `product`, `day`),
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_change_count_day_idx` ON `account_change_count` (`day`);--> statement-breakpoint
ALTER TABLE `connection` ADD `changes_outcome` text;--> statement-breakpoint
ALTER TABLE `connection` ADD `changes_behind` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `connection` ADD `changes_read_until` integer;--> statement-breakpoint
ALTER TABLE `connection` ADD `changes_read_ids` text;