ALTER TABLE `memories` ADD `project_id` text REFERENCES project(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `memories` ADD `superseded_at` integer;--> statement-breakpoint
ALTER TABLE `memories` ADD `revoked_at` integer;--> statement-breakpoint
CREATE INDEX `memories_projectId_idx` ON `memories` (`project_id`);--> statement-breakpoint
UPDATE `memories` SET `project_id` = (SELECT `project_id` FROM `chat` WHERE `chat`.`id` = `memories`.`chat_id`) WHERE `memories`.`project_id` IS NULL AND `memories`.`chat_id` IS NOT NULL;