CREATE TABLE `tool_approval` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`message_id` text,
	`tool_call_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`proposed_input` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`decision_version` integer DEFAULT 0 NOT NULL,
	`reason` text,
	`decided_by` text,
	`decided_at` integer,
	`executed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `chat`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `chat_message`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tool_approval_tool_call_id_unique` ON `tool_approval` (`tool_call_id`);--> statement-breakpoint
CREATE INDEX `tool_approval_chat_id_idx` ON `tool_approval` (`chat_id`);--> statement-breakpoint
CREATE INDEX `tool_approval_message_id_idx` ON `tool_approval` (`message_id`);
