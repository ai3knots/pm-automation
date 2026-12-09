CREATE TYPE "public"."proposal_source" AS ENUM('call', 'system');--> statement-breakpoint
CREATE TYPE "public"."reminder_kind" AS ENUM('forms_unreturned', 'client_waiting', 'review_waiting');--> statement-breakpoint
CREATE TABLE "reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dedupe_key" text NOT NULL,
	"kind" "reminder_kind" NOT NULL,
	"level" integer NOT NULL,
	"project_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"proposal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminders_level_known" CHECK ("reminders"."level" in (1, 2))
);
--> statement-breakpoint
ALTER TABLE "agent_proposals" ALTER COLUMN "session_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD COLUMN "source" "proposal_source" DEFAULT 'call' NOT NULL;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_card_id_tasks_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_proposal_id_agent_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."agent_proposals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reminders_dedupe_key_unique" ON "reminders" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "reminders_project_idx" ON "reminders" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD CONSTRAINT "agent_proposals_source_matches_session" CHECK (("agent_proposals"."source" = 'call') = ("agent_proposals"."session_id" is not null));