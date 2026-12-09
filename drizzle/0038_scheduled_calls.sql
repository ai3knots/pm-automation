CREATE TYPE "public"."scheduled_call_state" AS ENUM('queued', 'held', 'placed', 'done', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "scheduled_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"flow" "agent_flow" NOT NULL,
	"state" "scheduled_call_state" DEFAULT 'queued' NOT NULL,
	"earliest_at" timestamp with time zone NOT NULL,
	"latest_at" timestamp with time zone NOT NULL,
	"reason" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"approved_by_id" uuid,
	"session_id" uuid,
	"placed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scheduled_calls_window" CHECK ("scheduled_calls"."latest_at" > "scheduled_calls"."earliest_at")
);
--> statement-breakpoint
ALTER TABLE "scheduled_calls" ADD CONSTRAINT "scheduled_calls_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_calls" ADD CONSTRAINT "scheduled_calls_approved_by_id_staff_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_calls" ADD CONSTRAINT "scheduled_calls_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scheduled_calls_state_idx" ON "scheduled_calls" USING btree ("state","earliest_at");--> statement-breakpoint
CREATE UNIQUE INDEX "scheduled_calls_one_live" ON "scheduled_calls" USING btree ("project_id","flow") WHERE "scheduled_calls"."state" in ('queued', 'held', 'placed');