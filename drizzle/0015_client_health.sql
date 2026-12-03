CREATE TYPE "public"."concern_severity" AS ENUM('minor', 'major');--> statement-breakpoint
CREATE TYPE "public"."concern_source" AS ENUM('staff', 'agent');--> statement-breakpoint
CREATE TYPE "public"."concern_status" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."health_checkpoint" AS ENUM('welcome_call', 'editorial_review', 'cover_approval', 'manuscript_finalization', 'before_publishing', 'after_publishing');--> statement-breakpoint
CREATE TYPE "public"."health_rating" AS ENUM('green', 'yellow', 'red');--> statement-breakpoint
CREATE TABLE "concerns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"severity" "concern_severity" NOT NULL,
	"status" "concern_status" DEFAULT 'open' NOT NULL,
	"source" "concern_source" DEFAULT 'staff' NOT NULL,
	"raised_by_id" uuid,
	"owner_id" uuid,
	"resolution" text,
	"resolved_by_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "concerns_summary_present" CHECK (length(trim("concerns"."summary")) > 0),
	CONSTRAINT "concerns_staff_raiser" CHECK (("concerns"."source" = 'staff') = ("concerns"."raised_by_id" is not null)),
	CONSTRAINT "concerns_resolution_matches_status" CHECK (("concerns"."status" = 'resolved') = ("concerns"."resolved_at" is not null and "concerns"."resolved_by_id" is not null and "concerns"."resolution" is not null))
);
--> statement-breakpoint
CREATE TABLE "health_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "health_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"project_id" uuid NOT NULL,
	"rating" "health_rating" NOT NULL,
	"reason" text NOT NULL,
	"checkpoint" "health_checkpoint",
	"recorded_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "health_events_reason_present" CHECK (length(trim("health_events"."reason")) > 0)
);
--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "spoken_promises" text[];--> statement-breakpoint
ALTER TABLE "concerns" ADD CONSTRAINT "concerns_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concerns" ADD CONSTRAINT "concerns_raised_by_id_staff_users_id_fk" FOREIGN KEY ("raised_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concerns" ADD CONSTRAINT "concerns_owner_id_staff_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concerns" ADD CONSTRAINT "concerns_resolved_by_id_staff_users_id_fk" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_events" ADD CONSTRAINT "health_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "health_events" ADD CONSTRAINT "health_events_recorded_by_id_staff_users_id_fk" FOREIGN KEY ("recorded_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "concerns_project_status_idx" ON "concerns" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "health_events_project_idx" ON "health_events" USING btree ("project_id","sequence");