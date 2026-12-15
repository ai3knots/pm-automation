CREATE TYPE "public"."call_stage" AS ENUM('opening', 'conversation', 'escalation', 'closing');--> statement-breakpoint
CREATE TYPE "public"."card_origin" AS ENUM('client_request', 'team');--> statement-breakpoint
CREATE TYPE "public"."knowledge_audience" AS ENUM('client_safe', 'staff');--> statement-breakpoint
CREATE TYPE "public"."knowledge_state" AS ENUM('draft', 'approved', 'retired');--> statement-breakpoint
CREATE TABLE "knowledge_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic" text NOT NULL,
	"audience" "knowledge_audience" DEFAULT 'client_safe' NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"state" "knowledge_state" DEFAULT 'draft' NOT NULL,
	"drafted_by_ai" boolean DEFAULT false NOT NULL,
	"approved_by_id" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_entries_approval_complete" CHECK (("knowledge_entries"."state" = 'approved') = ("knowledge_entries"."approved_by_id" is not null and "knowledge_entries"."approved_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "stage" "call_stage" DEFAULT 'opening' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "connected" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "agent_origin" "card_origin";--> statement-breakpoint
ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_approved_by_id_staff_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_entries_topic_unique" ON "knowledge_entries" USING btree ("topic");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_actions_idempotency_unique" ON "ai_actions" USING btree ("idempotency_key");--> statement-breakpoint
-- Calls that already happened: connected if the client was looked up on them.
UPDATE "agent_sessions" SET "connected" = true WHERE EXISTS (SELECT 1 FROM "agent_events" e WHERE e."session_id" = "agent_sessions"."id" AND e."tool" = 'get_status' AND e."outcome" = 'allowed');--> statement-breakpoint
-- Finished calls are past every stage.
UPDATE "agent_sessions" SET "stage" = 'closing' WHERE "ended_at" IS NOT NULL;--> statement-breakpoint
-- Cards a voice agent made: the client's own questions, callbacks and hand-overs come back on a later call; the rest were for the team.
UPDATE "tasks" SET "agent_origin" = CASE WHEN "title" LIKE 'Answer the client: %' OR "title" LIKE 'Call back: %' OR "title" LIKE 'Take over from the voice agent: %' THEN 'client_request'::"card_origin" ELSE 'team'::"card_origin" END WHERE "agent_session_id" IS NOT NULL;
