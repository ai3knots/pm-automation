-- Client work is stored as tasks since 0032. This removes the table it came from and
-- renames what still carried its name. Hand-written.
-- Stops, changing nothing, if anything in the old table has no task.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "deliverables" d
    WHERE NOT EXISTS (SELECT 1 FROM "tasks" t WHERE t."id" = d."id" AND t."client_type" IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'A deliverable has no matching task, so nothing was removed';
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "deliverable_id";--> statement-breakpoint
DROP TABLE "deliverables";--> statement-breakpoint
DROP TYPE "public"."deliverable_status";--> statement-breakpoint
DROP TYPE "public"."waiting_on";--> statement-breakpoint
ALTER TYPE "public"."deliverable_type" RENAME TO "client_work_type";--> statement-breakpoint
ALTER TABLE "deliverable_versions" RENAME TO "task_versions";--> statement-breakpoint
ALTER TABLE "task_versions" RENAME COLUMN "deliverable_id" TO "task_id";--> statement-breakpoint
ALTER TABLE "task_versions" RENAME CONSTRAINT "deliverable_versions_pkey" TO "task_versions_pkey";--> statement-breakpoint
ALTER TABLE "task_versions" RENAME CONSTRAINT "deliverable_versions_deliverable_id_tasks_id_fk" TO "task_versions_task_id_tasks_id_fk";--> statement-breakpoint
ALTER TABLE "task_versions" RENAME CONSTRAINT "deliverable_versions_created_by_id_staff_users_id_fk" TO "task_versions_created_by_id_staff_users_id_fk";--> statement-breakpoint
ALTER TABLE "task_versions" RENAME CONSTRAINT "deliverable_versions_number_positive" TO "task_versions_number_positive";--> statement-breakpoint
ALTER INDEX "deliverable_versions_number_unique" RENAME TO "task_versions_number_unique";--> statement-breakpoint
ALTER TABLE "version_events" RENAME CONSTRAINT "version_events_version_id_deliverable_versions_id_fk" TO "version_events_version_id_task_versions_id_fk";--> statement-breakpoint
ALTER TABLE "complimentary_events" RENAME COLUMN "deliverable_id" TO "task_id";--> statement-breakpoint
ALTER TABLE "complimentary_events" RENAME CONSTRAINT "complimentary_events_deliverable_id_tasks_id_fk" TO "complimentary_events_task_id_tasks_id_fk";--> statement-breakpoint
ALTER INDEX "complimentary_events_deliverable_idx" RENAME TO "complimentary_events_task_idx";
