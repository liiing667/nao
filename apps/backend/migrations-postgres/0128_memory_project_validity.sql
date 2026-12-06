ALTER TABLE "memories" ADD COLUMN "project_id" text;--> statement-breakpoint
ALTER TABLE "memories" ADD COLUMN "superseded_at" timestamp;--> statement-breakpoint
ALTER TABLE "memories" ADD COLUMN "revoked_at" timestamp;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memories_projectId_idx" ON "memories" USING btree ("project_id");--> statement-breakpoint
UPDATE "memories" SET "project_id" = (SELECT "project_id" FROM "chat" WHERE "chat"."id" = "memories"."chat_id") WHERE "memories"."project_id" IS NULL AND "memories"."chat_id" IS NOT NULL;