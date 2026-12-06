CREATE TABLE "tool_approval" (
	"id" text PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"message_id" text,
	"tool_call_id" text NOT NULL,
	"tool_name" text NOT NULL,
	"proposed_input" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decision_version" integer DEFAULT 0 NOT NULL,
	"reason" text,
	"decided_by" text,
	"decided_at" timestamp,
	"executed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tool_approval_tool_call_id_unique" UNIQUE("tool_call_id")
);
--> statement-breakpoint
ALTER TABLE "tool_approval" ADD CONSTRAINT "tool_approval_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_approval" ADD CONSTRAINT "tool_approval_message_id_chat_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_approval" ADD CONSTRAINT "tool_approval_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tool_approval_chat_id_idx" ON "tool_approval" USING btree ("chat_id");--> statement-breakpoint
CREATE INDEX "tool_approval_message_id_idx" ON "tool_approval" USING btree ("message_id");
