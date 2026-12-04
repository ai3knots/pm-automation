CREATE TYPE "public"."project_color" AS ENUM('blue', 'violet', 'plum', 'teal', 'brown', 'slate');--> statement-breakpoint
CREATE TYPE "public"."project_icon" AS ENUM('book', 'feather', 'leaf', 'compass', 'heart', 'star', 'moon', 'mountain', 'globe', 'sparkles', 'school', 'paw');--> statement-breakpoint
CREATE TABLE "project_account_managers" (
	"project_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_account_managers_project_id_staff_id_pk" PRIMARY KEY("project_id","staff_id")
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "icon" "project_icon" DEFAULT 'book' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "color" "project_color" DEFAULT 'blue' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "created_by_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "end_date" date;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "budget_cents" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "estimated_hours" numeric(7, 2);--> statement-breakpoint
ALTER TABLE "project_account_managers" ADD CONSTRAINT "project_account_managers_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_account_managers" ADD CONSTRAINT "project_account_managers_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_account_managers_staff_idx" ON "project_account_managers" USING btree ("staff_id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_id_staff_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_dates_in_order" CHECK ("projects"."end_date" >= "projects"."start_date");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_budget_valid" CHECK ("projects"."budget_cents" >= 0);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_estimated_hours_valid" CHECK ("projects"."estimated_hours" >= 0);--> statement-breakpoint
-- Whoever made each existing project, where the timeline says.
UPDATE "projects" SET "created_by_id" = (
	SELECT "recorded_by_staff_id" FROM "timeline_entries"
	WHERE "timeline_entries"."project_id" = "projects"."id"
		AND "timeline_entries"."kind" = 'record_change'
		AND "timeline_entries"."summary" = 'Project created'
	ORDER BY "timeline_entries"."recorded_at"
	LIMIT 1
);
