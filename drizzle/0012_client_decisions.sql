CREATE TYPE "public"."decision_channel" AS ENUM('call', 'email', 'message', 'meeting');--> statement-breakpoint
ALTER TYPE "public"."review_kind" ADD VALUE 'client_approved';--> statement-breakpoint
ALTER TYPE "public"."review_kind" ADD VALUE 'client_changes_requested';--> statement-breakpoint
ALTER TYPE "public"."review_kind" ADD VALUE 'client_decision_withdrawn';--> statement-breakpoint
ALTER TABLE "version_events" ADD COLUMN "channel" "decision_channel";--> statement-breakpoint
ALTER TABLE "version_events" ADD COLUMN "said_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "version_events" ADD COLUMN "before" jsonb;