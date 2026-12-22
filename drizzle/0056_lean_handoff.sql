-- "No deadline" used to be a deadline reason. Now it is a way the date can be held.
UPDATE "handoffs" SET "date_flexibility" = 'none' WHERE "deadline_reason" = 'none' AND "date_flexibility" IS NULL;--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "welcome_call_at";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "deadline_reason";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "manuscript_arrives_on";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "manuscript_next_move";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "goal";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "success_note";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "decision_maker";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "decision_maker_note";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "risk_note";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "comparables";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN IF EXISTS "special_requests";
