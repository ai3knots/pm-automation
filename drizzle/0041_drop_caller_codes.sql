DROP TABLE "agent_verifications" CASCADE;--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP COLUMN "verified_at";--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP COLUMN "verification_method";--> statement-breakpoint
DROP TYPE "public"."code_channel";--> statement-breakpoint
DROP TYPE "public"."verification_method";