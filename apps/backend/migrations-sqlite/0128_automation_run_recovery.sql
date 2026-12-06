CREATE TABLE `automation_run_step` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`automation_id` text NOT NULL,
	`parent_step_id` text,
	`step_key` text NOT NULL,
	`sequence` integer DEFAULT 0 NOT NULL,
	`kind` text DEFAULT 'tool' NOT NULL,
	`tool_name` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`input_json` text,
	`output_json` text,
	`external_type` text,
	`external_id` text,
	`destination` text,
	`notification_id` text,
	`revocable` integer DEFAULT false NOT NULL,
	`revoked_at` integer,
	`revoke_error` text,
	`attempt` integer DEFAULT 1 NOT NULL,
	`error_message` text,
	`started_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`completed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `automation_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`automation_id`) REFERENCES `automation`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_step_id`) REFERENCES `automation_run_step`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_run_step_run_key_unique` ON `automation_run_step` (`run_id`,`step_key`);--> statement-breakpoint
CREATE INDEX `automation_run_step_run_sequence_idx` ON `automation_run_step` (`run_id`,`sequence`,`created_at`);--> statement-breakpoint
CREATE INDEX `automation_run_step_automation_status_idx` ON `automation_run_step` (`automation_id`,`status`);--> statement-breakpoint
CREATE INDEX `automation_run_step_notificationId_idx` ON `automation_run_step` (`notification_id`);--> statement-breakpoint
CREATE INDEX `automation_run_step_external_idx` ON `automation_run_step` (`external_type`,`external_id`);--> statement-breakpoint
ALTER TABLE `automation_run` ADD `retry_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `automation_run` ADD `resumed_at` integer;