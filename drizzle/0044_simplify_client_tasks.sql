ALTER TABLE "complimentary_events" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "revision_items" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "task_dependencies" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "task_versions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "version_events" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "complimentary_events" CASCADE;--> statement-breakpoint
DROP TABLE "revision_items" CASCADE;--> statement-breakpoint
DROP TABLE "task_dependencies" CASCADE;--> statement-breakpoint
DROP TABLE "task_versions" CASCADE;--> statement-breakpoint
DROP TABLE "version_events" CASCADE;--> statement-breakpoint
ALTER TABLE "project_plans" DROP CONSTRAINT "project_plans_revision_rounds_match_policy";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_revision_rounds_valid";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_revision_rounds_match_policy";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_client_fields_on_client_work_only";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_client_work_shape";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_plan_id_project_plans_id_fk";
--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "sent_to_client_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "sent_to_client_by_id" uuid;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_sent_to_client_by_id_staff_users_id_fk" FOREIGN KEY ("sent_to_client_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_plans" DROP COLUMN "revision_policy";--> statement-breakpoint
ALTER TABLE "project_plans" DROP COLUMN "revision_rounds";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "revision_policy";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "revision_rounds";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "version";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "plan_id";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "revision_path";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "resume_stage";--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_sent_is_whole" CHECK (("attachments"."sent_to_client_at" is null) = ("attachments"."sent_to_client_by_id" is null));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_client_fields_on_client_work_only" CHECK ("tasks"."client_type" is not null or ("tasks"."client_next_step" is null and "tasks"."waiting_since" is null));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_client_work_shape" CHECK ("tasks"."client_type" is null or "tasks"."related_task_id" is null);--> statement-breakpoint
DROP TYPE "public"."complimentary_kind";--> statement-breakpoint
DROP TYPE "public"."decision_channel";--> statement-breakpoint
DROP TYPE "public"."review_kind";--> statement-breakpoint
DROP TYPE "public"."task_status";--> statement-breakpoint
DROP TYPE "public"."revision_path";--> statement-breakpoint
DROP TYPE "public"."revision_policy";