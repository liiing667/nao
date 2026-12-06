CREATE TABLE "automation_run_step" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"automation_id" text NOT NULL,
	"parent_step_id" text,
	"step_key" text NOT NULL,
	"sequence" integer DEFAULT 0 NOT NULL,
	"kind" text DEFAULT 'tool' NOT NULL,
	"tool_name" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"input_json" jsonb,
	"output_json" jsonb,
	"external_type" text,
	"external_id" text,
	"destination" text,
	"notification_id" text,
	"revocable" boolean DEFAULT false NOT NULL,
	"revoked_at" timestamp,
	"revoke_error" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"error_message" text,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "automation_run" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "automation_run" ADD COLUMN "resumed_at" timestamp;--> statement-breakpoint
ALTER TABLE "automation_run_step" ADD CONSTRAINT "automation_run_step_run_id_automation_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."automation_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_run_step" ADD CONSTRAINT "automation_run_step_automation_id_automation_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_run_step" ADD CONSTRAINT "automation_run_step_parent_step_id_automation_run_step_id_fk" FOREIGN KEY ("parent_step_id") REFERENCES "public"."automation_run_step"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "automation_run_step_run_key_unique" ON "automation_run_step" USING btree ("run_id","step_key");--> statement-breakpoint
CREATE INDEX "automation_run_step_run_sequence_idx" ON "automation_run_step" USING btree ("run_id","sequence","created_at");--> statement-breakpoint
CREATE INDEX "automation_run_step_automation_status_idx" ON "automation_run_step" USING btree ("automation_id","status");--> statement-breakpoint
CREATE INDEX "automation_run_step_notificationId_idx" ON "automation_run_step" USING btree ("notification_id");--> statement-breakpoint
CREATE INDEX "automation_run_step_external_idx" ON "automation_run_step" USING btree ("external_type","external_id");