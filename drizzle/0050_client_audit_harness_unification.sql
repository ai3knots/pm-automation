ALTER TABLE "qa_chat_threads" RENAME TO "ai_harness_threads";--> statement-breakpoint
ALTER TABLE "qa_chat_messages" RENAME TO "ai_harness_messages";--> statement-breakpoint
ALTER INDEX IF EXISTS "qa_chat_threads_scope_idx" RENAME TO "ai_harness_threads_scope_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "qa_chat_threads_creator_idx" RENAME TO "ai_harness_threads_creator_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "qa_chat_messages_thread_idx" RENAME TO "ai_harness_messages_thread_idx";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_harness_runs_client_idx" ON "ai_harness_runs" USING btree ("client_id","started_at");--> statement-breakpoint
UPDATE "ai_harness_runs" SET "agent" = 'client_audit', "trigger" = 'client_audit_chat' WHERE "agent" = 'qa_assistant';
