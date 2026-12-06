CREATE TABLE "story_refresh_commit" (
	"id" text PRIMARY KEY NOT NULL,
	"story_id" text NOT NULL,
	"story_version_id" text NOT NULL,
	"parent_version_number" integer NOT NULL,
	"version_number" integer NOT NULL,
	"trigger" text NOT NULL,
	"actor_user_id" text,
	"activity_id" text,
	"filter_snapshot" jsonb,
	"artifact" jsonb,
	"artifact_digest" text NOT NULL,
	"query_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "story_refresh_commit_story_version_id_unique" UNIQUE("story_version_id")
);
--> statement-breakpoint
ALTER TABLE "story_refresh_commit" ADD CONSTRAINT "story_refresh_commit_story_id_story_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."story"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "story_refresh_commit" ADD CONSTRAINT "story_refresh_commit_story_version_id_story_version_id_fk" FOREIGN KEY ("story_version_id") REFERENCES "public"."story_version"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "story_refresh_commit" ADD CONSTRAINT "story_refresh_commit_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "story_refresh_commit_storyId_idx" ON "story_refresh_commit" USING btree ("story_id");
--> statement-breakpoint
CREATE INDEX "story_refresh_commit_activityId_idx" ON "story_refresh_commit" USING btree ("activity_id");
