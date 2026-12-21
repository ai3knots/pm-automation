ALTER TYPE "public"."task_stage" ADD VALUE IF NOT EXISTS 'onboarded' BEFORE 'todo';--> statement-breakpoint
ALTER TYPE "public"."task_stage" ADD VALUE IF NOT EXISTS 'revisions' AFTER 'review';--> statement-breakpoint
ALTER TYPE "public"."task_stage" ADD VALUE IF NOT EXISTS 'ready' AFTER 'waiting';--> statement-breakpoint
ALTER TYPE "public"."task_stage" ADD VALUE IF NOT EXISTS 'published';--> statement-breakpoint
ALTER TYPE "public"."reminder_kind" ADD VALUE IF NOT EXISTS 'ready_unsent';
