CREATE TYPE "public"."follow_up_kind" AS ENUM('recap', 'form_link', 'reply_thread', 'plan_summary');--> statement-breakpoint
CREATE TYPE "public"."follow_up_state" AS ENUM('waiting', 'sent', 'queued', 'stopped', 'failed');--> statement-breakpoint
CREATE TABLE "call_follow_ups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "follow_up_kind" NOT NULL,
	"detail" text,
	"brief_type" "brief_type",
	"state" "follow_up_state" DEFAULT 'waiting' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"email_id" uuid,
	"proposal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "call_follow_ups" ADD CONSTRAINT "call_follow_ups_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_follow_ups" ADD CONSTRAINT "call_follow_ups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_follow_ups" ADD CONSTRAINT "call_follow_ups_email_id_emails_id_fk" FOREIGN KEY ("email_id") REFERENCES "public"."emails"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_follow_ups" ADD CONSTRAINT "call_follow_ups_proposal_id_agent_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."agent_proposals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "call_follow_ups_session_kind_unique" ON "call_follow_ups" USING btree ("session_id","kind");--> statement-breakpoint
CREATE INDEX "call_follow_ups_state_idx" ON "call_follow_ups" USING btree ("state","created_at");