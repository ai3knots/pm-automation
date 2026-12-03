CREATE TYPE "public"."agent_consent" AS ENUM('not_asked', 'granted', 'declined');--> statement-breakpoint
CREATE TYPE "public"."agent_end_reason" AS ENUM('completed', 'handed_over', 'consent_declined', 'stopped');--> statement-breakpoint
CREATE TYPE "public"."agent_flow" AS ENUM('status_update', 'brief_gathering', 'welcome_call');--> statement-breakpoint
CREATE TYPE "public"."agent_mode" AS ENUM('simulated', 'phone');--> statement-breakpoint
CREATE TYPE "public"."agent_outcome" AS ENUM('allowed', 'refused');--> statement-breakpoint
CREATE TYPE "public"."agent_verification" AS ENUM('pending', 'verified', 'failed');--> statement-breakpoint
CREATE TYPE "public"."consent_kind" AS ENUM('ai_calls', 'recording', 'outbound_ai_calls');--> statement-breakpoint
CREATE TYPE "public"."consent_method" AS ENUM('on_call', 'spoken_to_staff', 'email', 'written');--> statement-breakpoint
CREATE TYPE "public"."proposal_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
ALTER TYPE "public"."recorder_type" ADD VALUE 'agent';--> statement-breakpoint
CREATE TABLE "agent_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "agent_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"session_id" uuid,
	"tool" text NOT NULL,
	"outcome" "agent_outcome" NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_flows" (
	"flow" "agent_flow" PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_by_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "proposal_status" DEFAULT 'pending' NOT NULL,
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_proposals_decision_complete" CHECK (("agent_proposals"."status" <> 'pending') = ("agent_proposals"."decided_by_id" is not null and "agent_proposals"."decided_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "agent_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flow" "agent_flow" NOT NULL,
	"mode" "agent_mode" NOT NULL,
	"project_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"platform_conversation_id" text,
	"started_by_id" uuid,
	"verification" "agent_verification" DEFAULT 'pending' NOT NULL,
	"consent" "agent_consent" DEFAULT 'not_asked' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" "agent_end_reason",
	"transcript" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_sessions_end_complete" CHECK (("agent_sessions"."ended_at" is null) = ("agent_sessions"."end_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "consent_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "consent_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"client_id" uuid NOT NULL,
	"kind" "consent_kind" NOT NULL,
	"granted" boolean NOT NULL,
	"method" "consent_method" NOT NULL,
	"evidence" text NOT NULL,
	"recorded_by_id" uuid,
	"session_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_events_evidence_present" CHECK (length(trim("consent_events"."evidence")) > 0),
	CONSTRAINT "consent_events_one_recorder" CHECK (("consent_events"."recorded_by_id" is null) <> ("consent_events"."session_id" is null))
);
--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD COLUMN "agent_session_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_events" ADD CONSTRAINT "agent_events_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_flows" ADD CONSTRAINT "agent_flows_updated_by_id_staff_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD CONSTRAINT "agent_proposals_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD CONSTRAINT "agent_proposals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD CONSTRAINT "agent_proposals_decided_by_id_staff_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD CONSTRAINT "agent_sessions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD CONSTRAINT "agent_sessions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD CONSTRAINT "agent_sessions_started_by_id_staff_users_id_fk" FOREIGN KEY ("started_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_recorded_by_id_staff_users_id_fk" FOREIGN KEY ("recorded_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_events_session_idx" ON "agent_events" USING btree ("session_id","sequence");--> statement-breakpoint
CREATE INDEX "agent_proposals_status_idx" ON "agent_proposals" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "agent_proposals_session_idx" ON "agent_proposals" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_sessions_token_unique" ON "agent_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_sessions_platform_unique" ON "agent_sessions" USING btree ("platform_conversation_id");--> statement-breakpoint
CREATE INDEX "agent_sessions_project_idx" ON "agent_sessions" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "agent_sessions_created_idx" ON "agent_sessions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "consent_events_client_idx" ON "consent_events" USING btree ("client_id","sequence");--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD CONSTRAINT "timeline_entries_agent_session_id_agent_sessions_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD CONSTRAINT "timeline_entries_agent_session" CHECK (("timeline_entries"."recorded_by_type"::text = 'agent') = ("timeline_entries"."agent_session_id" is not null));