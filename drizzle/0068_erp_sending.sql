ALTER TABLE "erp_state" ADD COLUMN "send_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "internal" boolean DEFAULT false NOT NULL;
