CREATE TABLE "model_failover_run" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL REFERENCES "project"("id") ON DELETE cascade,
	"chat_id" text REFERENCES "chat"("id") ON DELETE cascade,
	"message_id" text,
	"user_id" text REFERENCES "user"("id") ON DELETE set null,
	"source" text NOT NULL DEFAULT 'chat',
	"requested_provider" text NOT NULL,
	"requested_model_id" text NOT NULL,
	"requested_config_id" text,
	"selected_provider" text,
	"selected_model_id" text,
	"selected_config_id" text,
	"status" text NOT NULL,
	"timeout_ms" integer NOT NULL,
	"max_concurrency" integer NOT NULL,
	"fallback_chain" jsonb NOT NULL,
	"error_message" text,
	"started_at" timestamp,
	"finished_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "model_failover_run_project_createdAt_idx" ON "model_failover_run" USING btree ("project_id","created_at");
--> statement-breakpoint
CREATE INDEX "model_failover_run_chatId_idx" ON "model_failover_run" USING btree ("chat_id");
--> statement-breakpoint
CREATE INDEX "model_failover_run_messageId_idx" ON "model_failover_run" USING btree ("message_id");
--> statement-breakpoint
CREATE INDEX "model_failover_run_status_idx" ON "model_failover_run" USING btree ("status");
--> statement-breakpoint
CREATE TABLE "model_failover_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL REFERENCES "model_failover_run"("id") ON DELETE cascade,
	"project_id" text NOT NULL REFERENCES "project"("id") ON DELETE cascade,
	"chat_id" text REFERENCES "chat"("id") ON DELETE cascade,
	"user_id" text REFERENCES "user"("id") ON DELETE set null,
	"sequence" integer NOT NULL,
	"role" text NOT NULL,
	"channel_key" text NOT NULL,
	"provider" text NOT NULL,
	"model_id" text NOT NULL,
	"llm_config_id" text,
	"status" text NOT NULL,
	"queue_position" integer,
	"concurrency_limit" integer NOT NULL,
	"started_at" timestamp,
	"finished_at" timestamp,
	"wait_ms" integer,
	"duration_ms" integer,
	"timeout_ms" integer NOT NULL,
	"error_code" text,
	"error_message" text,
	"usage" jsonb,
	"cost" jsonb,
	"cost_usd" double precision NOT NULL DEFAULT 0,
	"billing_status" text NOT NULL DEFAULT 'not_billed',
	"billing_key" text,
	"billing_message_id" text,
	"provider_request_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "model_failover_attempt_billing_key_unique" ON "model_failover_attempt" USING btree ("billing_key");
--> statement-breakpoint
CREATE INDEX "model_failover_attempt_run_sequence_idx" ON "model_failover_attempt" USING btree ("run_id","sequence");
--> statement-breakpoint
CREATE INDEX "model_failover_attempt_project_createdAt_idx" ON "model_failover_attempt" USING btree ("project_id","created_at");
--> statement-breakpoint
CREATE INDEX "model_failover_attempt_channel_status_idx" ON "model_failover_attempt" USING btree ("channel_key","status");
--> statement-breakpoint
CREATE INDEX "model_failover_attempt_chatId_idx" ON "model_failover_attempt" USING btree ("chat_id");
