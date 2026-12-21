ALTER TABLE "tasks" ADD COLUMN "brief_hash" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "brief_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "brief_summary" jsonb;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "brief_summary_hash" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "brief_synced_at" timestamp with time zone;
