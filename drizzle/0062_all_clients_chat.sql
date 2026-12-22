-- A chat on the Today page is about all of a person's clients, so it belongs to none.
ALTER TABLE "ai_harness_threads" ALTER COLUMN "client_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_harness_threads" ADD CONSTRAINT "ai_harness_threads_book_has_client" CHECK ("ai_harness_threads"."client_id" is not null or "ai_harness_threads"."project_id" is null);
