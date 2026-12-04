ALTER TABLE "agent_sessions" ALTER COLUMN "end_reason" SET DATA TYPE text;--> statement-breakpoint
-- Calls that ended on a refusal left a person to ring back, which is what a hand-over is.
UPDATE "agent_sessions" SET "end_reason" = 'handed_over' WHERE "end_reason" = 'consent_declined';--> statement-breakpoint
DROP TYPE "public"."agent_end_reason";--> statement-breakpoint
CREATE TYPE "public"."agent_end_reason" AS ENUM('completed', 'handed_over', 'stopped');--> statement-breakpoint
ALTER TABLE "agent_sessions" ALTER COLUMN "end_reason" SET DATA TYPE "public"."agent_end_reason" USING "end_reason"::"public"."agent_end_reason";--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP COLUMN "consent";--> statement-breakpoint
DROP TYPE "public"."agent_consent";