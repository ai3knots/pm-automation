-- Following the ERP's changes: what it held last, how far its log is read, and telling people.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'erp_update';--> statement-breakpoint
ALTER TABLE "erp_links" ADD COLUMN "synced" jsonb;--> statement-breakpoint
CREATE TABLE "erp_state" (
	"id" text PRIMARY KEY NOT NULL,
	"cursor" integer,
	"checked_at" timestamp with time zone,
	"full_check_at" timestamp with time zone,
	"error" text
);
