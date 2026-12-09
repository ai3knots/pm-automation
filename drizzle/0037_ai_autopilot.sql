CREATE TYPE "public"."ai_decision" AS ENUM('executed', 'queued', 'dropped', 'failed');--> statement-breakpoint
CREATE TYPE "public"."autopilot_mode" AS ENUM('off', 'suggest', 'auto');--> statement-breakpoint
ALTER TYPE "public"."recorder_type" ADD VALUE 'ai';--> statement-breakpoint
CREATE TABLE "ai_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"kind" text NOT NULL,
	"mode" "autopilot_mode" NOT NULL,
	"decision" "ai_decision" NOT NULL,
	"summary" text NOT NULL,
	"reason" text,
	"payload" jsonb,
	"undo" jsonb,
	"undone_at" timestamp with time zone,
	"undone_by_id" uuid,
	"proposal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_hands_off" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"set_by_id" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_policies" (
	"kind" text PRIMARY KEY NOT NULL,
	"mode" "autopilot_mode" NOT NULL,
	"updated_by_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_by_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_settings_one_row" CHECK ("ai_settings"."id")
);
--> statement-breakpoint
CREATE TABLE "project_briefings" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"summary" text NOT NULL,
	"priority" text NOT NULL,
	"risks" jsonb NOT NULL,
	"next_steps" jsonb NOT NULL,
	"input_hash" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_undone_by_id_staff_users_id_fk" FOREIGN KEY ("undone_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_proposal_id_agent_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."agent_proposals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_hands_off" ADD CONSTRAINT "ai_hands_off_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_hands_off" ADD CONSTRAINT "ai_hands_off_set_by_id_staff_users_id_fk" FOREIGN KEY ("set_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_policies" ADD CONSTRAINT "ai_policies_updated_by_id_staff_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_updated_by_id_staff_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_briefings" ADD CONSTRAINT "project_briefings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_actions_created_idx" ON "ai_actions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_actions_project_idx" ON "ai_actions" USING btree ("project_id","created_at");