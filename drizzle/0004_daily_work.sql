CREATE TYPE "public"."task_status" AS ENUM('open', 'done', 'cancelled');--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"assignee_id" uuid NOT NULL,
	"due_date" date,
	"status" "task_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deliverables" ADD COLUMN "client_next_step" text;--> statement-breakpoint
ALTER TABLE "deliverables" ADD COLUMN "internal_next_step" text;--> statement-breakpoint
ALTER TABLE "deliverables" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "deliverables" ADD COLUMN "waiting_since" date;--> statement-breakpoint
ALTER TABLE "deliverables" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "revision_rounds" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "platforms" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "inclusions" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_id_staff_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_project_idx" ON "tasks" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "tasks_assignee_status_idx" ON "tasks" USING btree ("assignee_id","status");--> statement-breakpoint
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_owner_id_staff_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deliverables_owner_idx" ON "deliverables" USING btree ("owner_id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_revision_rounds_valid" CHECK ("projects"."revision_rounds" >= 0);--> statement-breakpoint
-- The old single "next step" was labelled "may be told to the client", so it moves there.
UPDATE "deliverables" SET "client_next_step" = "next_step";
