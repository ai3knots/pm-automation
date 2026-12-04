CREATE TYPE "public"."task_priority" AS ENUM('low', 'medium', 'high', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."task_stage" AS ENUM('todo', 'in_progress', 'review', 'waiting', 'completed', 'on_hold', 'cancelled');--> statement-breakpoint
CREATE TABLE "project_members" (
	"project_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_members_project_id_staff_id_pk" PRIMARY KEY("project_id","staff_id")
);--> statement-breakpoint
CREATE TABLE "task_members" (
	"task_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_members_task_id_staff_id_pk" PRIMARY KEY("task_id","staff_id")
);--> statement-breakpoint
DROP INDEX "tasks_assignee_status_idx";--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "stage" "task_stage" DEFAULT 'todo' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "priority" "task_priority" DEFAULT 'medium' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "estimated_hours" numeric(7, 2) DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "deliverable_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "created_by_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "agent_session_id" uuid;--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD COLUMN "task_id" uuid;--> statement-breakpoint
-- Existing tasks get a middling priority and an hour, which their owners can correct.
ALTER TABLE "tasks" ALTER COLUMN "priority" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "estimated_hours" DROP DEFAULT;--> statement-breakpoint
UPDATE "tasks" SET "stage" = CASE "status"
	WHEN 'done' THEN 'completed'::"task_stage"
	WHEN 'cancelled' THEN 'cancelled'::"task_stage"
	ELSE 'todo'::"task_stage"
END;--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_members" ADD CONSTRAINT "task_members_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_members" ADD CONSTRAINT "task_members_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_members_staff_idx" ON "project_members" USING btree ("staff_id");--> statement-breakpoint
CREATE INDEX "task_members_staff_idx" ON "task_members" USING btree ("staff_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_deliverable_id_deliverables_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."deliverables"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_id_staff_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_agent_session_id_agent_sessions_id_fk" FOREIGN KEY ("agent_session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD CONSTRAINT "timeline_entries_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_assignee_stage_idx" ON "tasks" USING btree ("assignee_id","stage");--> statement-breakpoint
CREATE INDEX "timeline_entries_task_idx" ON "timeline_entries" USING btree ("task_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_dates_in_order" CHECK ("tasks"."due_date" >= "tasks"."start_date");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_estimated_hours_positive" CHECK ("tasks"."estimated_hours" > 0);--> statement-breakpoint
-- Whoever already has a task or follows up a deliverable is on that project.
INSERT INTO "project_members" ("project_id", "staff_id")
SELECT "project_id", "assignee_id" FROM "tasks" WHERE "stage" <> 'cancelled'
UNION
SELECT "project_id", "owner_id" FROM "deliverables" WHERE "owner_id" IS NOT NULL AND "archived_at" IS NULL;
