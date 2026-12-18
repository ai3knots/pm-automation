ALTER TYPE "public"."handoff_status" ADD VALUE IF NOT EXISTS 'submitted';--> statement-breakpoint
ALTER TYPE "public"."handoff_status" ADD VALUE IF NOT EXISTS 'returned';--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "source" text DEFAULT 'app' NOT NULL;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "deal_id" uuid;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "submitted_by_id" uuid;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "returned_reason" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "open_items" text[];--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "target_date" date;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "deadline_reason" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "date_flexibility" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "manuscript_arrives_on" date;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "manuscript_next_move" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "goal" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "success_note" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "revision_terms" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "deliverables_promised" text[];--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "extras_given" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "addons" jsonb;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "payment_status" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "work_may_start_unpaid" boolean;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "decision_maker" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "decision_maker_note" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "contact_days" text[];--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "contact_hours" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "language" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "risk_flags" text[];--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "risk_note" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "needs_signoff" boolean;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "signoff_note" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "comparables" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "special_requests" text[];--> statement-breakpoint
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_submitted_by_id_staff_users_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;
