CREATE TYPE "public"."agent_job_kind" AS ENUM('inspect_file', 'compare_files', 'look_up_listing', 'refresh_mail', 'refresh_forms');--> statement-breakpoint
CREATE TYPE "public"."agent_job_state" AS ENUM('queued', 'running', 'done', 'failed', 'expired');--> statement-breakpoint
CREATE TYPE "public"."call_direction" AS ENUM('outbound', 'inbound');--> statement-breakpoint
CREATE TYPE "public"."client_file_source" AS ENUM('email', 'form', 'version', 'upload');--> statement-breakpoint
CREATE TYPE "public"."code_channel" AS ENUM('email', 'sms');--> statement-breakpoint
CREATE TYPE "public"."verification_method" AS ENUM('otp_email', 'otp_sms', 'admin');--> statement-breakpoint
ALTER TYPE "public"."agent_flow" ADD VALUE 'all_in_one';--> statement-breakpoint
CREATE TABLE "agent_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid,
	"client_id" uuid NOT NULL,
	"kind" "agent_job_kind" NOT NULL,
	"input" jsonb NOT NULL,
	"state" "agent_job_state" DEFAULT 'queued' NOT NULL,
	"result" jsonb,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"channel" "code_channel" NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"source" "client_file_source" NOT NULL,
	"source_ref" text NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer,
	"sha256" text,
	"storage_name" text,
	"drive_file_id" text,
	"inspected_at" timestamp with time zone,
	"summary" jsonb,
	"error" text,
	"received_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_files_somewhere" CHECK ("client_files"."storage_name" is not null or "client_files"."drive_file_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "verification_method" "verification_method";--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "direction" "call_direction" DEFAULT 'outbound' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "caller_number" text;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "call_state" jsonb;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "digest" jsonb;--> statement-breakpoint
ALTER TABLE "agent_jobs" ADD CONSTRAINT "agent_jobs_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_jobs" ADD CONSTRAINT "agent_jobs_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_verifications" ADD CONSTRAINT "agent_verifications_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_verifications" ADD CONSTRAINT "agent_verifications_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_files" ADD CONSTRAINT "client_files_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_files" ADD CONSTRAINT "client_files_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_jobs_state_idx" ON "agent_jobs" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "agent_jobs_session_idx" ON "agent_jobs" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "agent_verifications_session_idx" ON "agent_verifications" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_verifications_client_idx" ON "agent_verifications" USING btree ("client_id","created_at");--> statement-breakpoint
CREATE INDEX "client_files_client_idx" ON "client_files" USING btree ("client_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "client_files_source_unique" ON "client_files" USING btree ("source","source_ref","name");