CREATE TYPE "public"."discovery_kind" AS ENUM('answer', 'interest');--> statement-breakpoint
CREATE TYPE "public"."discovery_topic" AS ENUM('success', 'series', 'author_brand', 'libraries_bookstores', 'website_social', 'international', 'other');--> statement-breakpoint
ALTER TYPE "public"."agent_end_reason" ADD VALUE 'voicemail';--> statement-breakpoint
CREATE TABLE "call_preps" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"package_lines" text[] DEFAULT '{}'::text[] NOT NULL,
	"concern_lines" text[] DEFAULT '{}'::text[] NOT NULL,
	"tight_deadline" boolean DEFAULT false NOT NULL,
	"updated_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "discovery_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "discovery_notes_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"project_id" uuid NOT NULL,
	"kind" "discovery_kind" NOT NULL,
	"topic" "discovery_topic" NOT NULL,
	"text" text NOT NULL,
	"recorded_by_id" uuid,
	"session_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_notes_text_present" CHECK (length(trim("discovery_notes"."text")) > 0),
	CONSTRAINT "discovery_notes_one_recorder" CHECK (("discovery_notes"."recorded_by_id" is null) <> ("discovery_notes"."session_id" is null))
);
--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "report" jsonb;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "do_not_call_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "do_not_call_by_id" uuid;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "do_not_call_session_id" uuid;--> statement-breakpoint
ALTER TABLE "concerns" ADD COLUMN "agent_session_id" uuid;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "promises_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "client_target_date" date;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "client_target_reason" text;--> statement-breakpoint
ALTER TABLE "call_preps" ADD CONSTRAINT "call_preps_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_preps" ADD CONSTRAINT "call_preps_updated_by_id_staff_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_notes" ADD CONSTRAINT "discovery_notes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_notes" ADD CONSTRAINT "discovery_notes_recorded_by_id_staff_users_id_fk" FOREIGN KEY ("recorded_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_notes" ADD CONSTRAINT "discovery_notes_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discovery_notes_project_idx" ON "discovery_notes" USING btree ("project_id","sequence");--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_do_not_call_by_id_staff_users_id_fk" FOREIGN KEY ("do_not_call_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_do_not_call_session_id_agent_sessions_id_fk" FOREIGN KEY ("do_not_call_session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concerns" ADD CONSTRAINT "concerns_agent_session_id_agent_sessions_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_do_not_call_source" CHECK (case when "clients"."do_not_call_at" is null then "clients"."do_not_call_by_id" is null and "clients"."do_not_call_session_id" is null else ("clients"."do_not_call_by_id" is null) <> ("clients"."do_not_call_session_id" is null) end);--> statement-breakpoint
-- Promises already cleared for calls count as decided.
UPDATE "handoffs" SET "promises_reviewed_at" = "updated_at" WHERE "spoken_promises" IS NOT NULL;--> statement-breakpoint
-- "Do not ring me with an AI" is carried over. Objections to AI or recording no longer block calls.
UPDATE "clients" SET
  "do_not_call_at" = latest."created_at",
  "do_not_call_by_id" = latest."recorded_by_id",
  "do_not_call_session_id" = latest."session_id"
FROM (
  SELECT DISTINCT ON ("client_id") "client_id", "granted", "created_at", "recorded_by_id", "session_id"
  FROM "consent_events" WHERE "kind" = 'outbound_ai_calls'
  ORDER BY "client_id", "sequence" DESC
) latest
WHERE latest."client_id" = "clients"."id" AND NOT latest."granted";
