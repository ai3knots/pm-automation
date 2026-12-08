ALTER TABLE "complimentary_events" DROP CONSTRAINT "complimentary_events_deliverable_id_deliverables_id_fk";
--> statement-breakpoint
ALTER TABLE "deliverable_versions" DROP CONSTRAINT "deliverable_versions_deliverable_id_deliverables_id_fk";
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "related_task_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "client_type" "deliverable_type";--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "client_next_step" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "version" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "revision_path" "revision_path";--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "waiting_since" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "resume_stage" "task_stage";--> statement-breakpoint
-- Each deliverable becomes a client-facing task with the same id, so that its
-- versions, history and links need no change. Hand-written.
INSERT INTO "tasks" (
  "id", "project_id", "title", "description", "assignee_id", "due_date", "stage", "priority",
  "estimated_hours", "client_type", "client_next_step", "version", "plan_id", "revision_path",
  "waiting_since", "resume_stage", "created_by_id", "created_at", "updated_at"
)
SELECT
  d."id",
  d."project_id",
  -- Compared as text: a new database adds some of these types in the same transaction.
  COALESCE(d."name", CASE d."type"::text
    WHEN 'editorial_review' THEN 'Editorial review'
    WHEN 'proofreading' THEN 'Proofreading'
    WHEN 'cover' THEN 'Cover'
    WHEN 'illustrations' THEN 'Illustrations'
    WHEN 'formatting' THEN 'Formatting'
    WHEN 'manuscript' THEN 'Manuscript'
    ELSE 'Other'
  END),
  d."internal_next_step",
  COALESCE(d."owner_id", p."pm_id", p."am_id", (
    SELECT s."id" FROM "staff_users" s
    WHERE s."role" IN ('ceo', 'vp', 'it') AND s."is_active"
    ORDER BY s."created_at", s."id" LIMIT 1
  )),
  d."due_date",
  (CASE WHEN d."archived_at" IS NULL THEN m."stage" ELSE 'cancelled' END)::"task_stage",
  'medium',
  1,
  d."type",
  d."client_next_step",
  d."version",
  d."plan_id",
  d."revision_path",
  d."waiting_since",
  (CASE
    WHEN d."archived_at" IS NULL THEN NULL
    WHEN m."stage" = 'on_hold' THEN 'in_progress'
    ELSE m."stage"
  END)::"task_stage",
  (SELECT v."created_by_id" FROM "deliverable_versions" v
    WHERE v."deliverable_id" = d."id" ORDER BY v."number" LIMIT 1),
  d."created_at",
  d."updated_at"
FROM "deliverables" d
JOIN "projects" p ON p."id" = d."project_id"
CROSS JOIN LATERAL (SELECT CASE
  WHEN d."status" = 'approved' THEN 'completed'
  WHEN d."status" = 'with_client' THEN 'waiting'
  WHEN d."status" = 'internal_review' THEN 'review'
  WHEN d."waiting_on" = 'client' THEN 'waiting'
  WHEN d."status" = 'changes_requested' THEN 'in_progress'
  WHEN d."status" = 'in_progress' AND d."waiting_on" = 'nobody' THEN 'on_hold'
  WHEN d."status" = 'in_progress' THEN 'in_progress'
  ELSE 'todo'
END AS "stage") m;--> statement-breakpoint
UPDATE "tasks" SET "related_task_id" = "deliverable_id" WHERE "deliverable_id" IS NOT NULL;--> statement-breakpoint
UPDATE "agent_proposals"
SET "payload" = ("payload" - 'deliverableId') || jsonb_build_object('taskId', "payload"->'deliverableId')
WHERE "payload" ? 'deliverableId';--> statement-breakpoint
ALTER TABLE "complimentary_events" ADD CONSTRAINT "complimentary_events_deliverable_id_tasks_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliverable_versions" ADD CONSTRAINT "deliverable_versions_deliverable_id_tasks_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_related_task_id_tasks_id_fk" FOREIGN KEY ("related_task_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_plan_id_project_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."project_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_client_fields_on_client_work_only" CHECK ("tasks"."client_type" is not null or ("tasks"."client_next_step" is null and "tasks"."version" is null and "tasks"."plan_id" is null and "tasks"."revision_path" is null and "tasks"."waiting_since" is null and "tasks"."resume_stage" is null));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_client_work_shape" CHECK ("tasks"."client_type" is null or ("tasks"."version" is not null and "tasks"."version" >= 1 and "tasks"."related_task_id" is null));