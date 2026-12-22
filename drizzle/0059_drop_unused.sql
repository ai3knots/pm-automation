-- The lead funnel, the per-book briefing and the email templates are gone from the app, so their
-- columns and tables go. Client records, their notes and their history stay.
DROP INDEX IF EXISTS "clients_open_pool_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "clients_followup_idx";--> statement-breakpoint
ALTER TABLE "clients" DROP CONSTRAINT IF EXISTS "clients_status_stage_match";--> statement-breakpoint
ALTER TABLE "clients" DROP CONSTRAINT IF EXISTS "clients_lost_reason_stage";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "lead_stage";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "source_id";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "gclid";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "keyword";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "campaign";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "utm_source";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "utm_medium";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "landing_page";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "next_follow_up_at";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "last_contacted_at";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "lost_reason";--> statement-breakpoint
ALTER TABLE "clients" DROP COLUMN "pool_entered_at";--> statement-breakpoint
ALTER TABLE "lead_notes" DROP COLUMN "next_follow_up_at";--> statement-breakpoint
DROP TABLE "lead_sources";--> statement-breakpoint
DROP TYPE "public"."lead_stage";--> statement-breakpoint
DROP TYPE "public"."lead_channel";--> statement-breakpoint
DROP TABLE "project_briefings";--> statement-breakpoint
DROP TABLE "email_templates";
