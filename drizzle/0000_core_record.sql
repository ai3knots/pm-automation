CREATE TYPE "public"."deliverable_status" AS ENUM('not_started', 'in_progress', 'internal_review', 'with_client', 'changes_requested', 'approved');--> statement-breakpoint
CREATE TYPE "public"."deliverable_type" AS ENUM('editorial_review', 'cover', 'manuscript', 'other');--> statement-breakpoint
CREATE TYPE "public"."project_stage" AS ENUM('onboarding', 'production', 'finalization', 'assessment', 'publishing', 'published');--> statement-breakpoint
CREATE TYPE "public"."project_state" AS ENUM('active', 'on_hold', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."recorder_type" AS ENUM('staff', 'system');--> statement-breakpoint
CREATE TYPE "public"."staff_role" AS ENUM('admin', 'pm', 'am');--> statement-breakpoint
CREATE TYPE "public"."timeline_kind" AS ENUM('call', 'email', 'message', 'note', 'record_change');--> statement-breakpoint
CREATE TYPE "public"."waiting_on" AS ENUM('team', 'client', 'nobody');--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	"preferred_channel" text,
	"time_zone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deliverables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"type" "deliverable_type" NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" "deliverable_status" DEFAULT 'not_started' NOT NULL,
	"waiting_on" "waiting_on" NOT NULL,
	"due_date" date,
	"next_step" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deliverables_version_positive" CHECK ("deliverables"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"book_title" text NOT NULL,
	"genre" text,
	"package" text,
	"pm_id" uuid,
	"am_id" uuid,
	"stage" "project_stage" DEFAULT 'onboarding' NOT NULL,
	"state" "project_state" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role" "staff_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "timeline_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_by_type" "recorder_type" NOT NULL,
	"recorded_by_staff_id" uuid,
	"kind" timeline_kind NOT NULL,
	"summary" text NOT NULL,
	"client_safe" boolean DEFAULT false NOT NULL,
	"changes" jsonb,
	"corrects_entry_id" uuid,
	CONSTRAINT "timeline_entries_staff_recorder" CHECK (("timeline_entries"."recorded_by_type" = 'staff') = ("timeline_entries"."recorded_by_staff_id" is not null)),
	CONSTRAINT "timeline_entries_summary_present" CHECK (length(trim("timeline_entries"."summary")) > 0)
);
--> statement-breakpoint
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_pm_id_staff_users_id_fk" FOREIGN KEY ("pm_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_am_id_staff_users_id_fk" FOREIGN KEY ("am_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD CONSTRAINT "timeline_entries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD CONSTRAINT "timeline_entries_recorded_by_staff_id_staff_users_id_fk" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD CONSTRAINT "timeline_entries_corrects_entry_id_timeline_entries_id_fk" FOREIGN KEY ("corrects_entry_id") REFERENCES "public"."timeline_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deliverables_project_idx" ON "deliverables" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "projects_client_idx" ON "projects" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "projects_pm_idx" ON "projects" USING btree ("pm_id");--> statement-breakpoint
CREATE INDEX "projects_am_idx" ON "projects" USING btree ("am_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_users_email_unique" ON "staff_users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "timeline_entries_project_time_idx" ON "timeline_entries" USING btree ("project_id","occurred_at");