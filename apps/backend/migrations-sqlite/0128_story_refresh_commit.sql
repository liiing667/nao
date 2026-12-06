CREATE TABLE `story_refresh_commit` (
	`id` text PRIMARY KEY NOT NULL,
	`story_id` text NOT NULL,
	`story_version_id` text NOT NULL,
	`parent_version_number` integer NOT NULL,
	`version_number` integer NOT NULL,
	`trigger` text NOT NULL,
	`actor_user_id` text,
	`activity_id` text,
	`filter_snapshot` text,
	`artifact` text,
	`artifact_digest` text NOT NULL,
	`query_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `story_refresh_commit_story_version_id_unique` UNIQUE(`story_version_id`),
	FOREIGN KEY (`story_id`) REFERENCES `story`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`story_version_id`) REFERENCES `story_version`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `story_refresh_commit_storyId_idx` ON `story_refresh_commit` (`story_id`);
--> statement-breakpoint
CREATE INDEX `story_refresh_commit_activityId_idx` ON `story_refresh_commit` (`activity_id`);
