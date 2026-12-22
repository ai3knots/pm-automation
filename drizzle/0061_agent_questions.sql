-- The project agent's questions for the PM, each with the answer it got, so none is asked twice.
CREATE TABLE "client_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"question" text NOT NULL,
	"why" text,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"outcome" text,
	"answer" text,
	"closed_by_id" uuid,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_questions_question_present" CHECK (length(trim("client_questions"."question")) > 0),
	CONSTRAINT "client_questions_closed_complete" CHECK (("client_questions"."outcome" is null) = ("client_questions"."closed_at" is null)),
	CONSTRAINT "client_questions_answer_matches" CHECK (("client_questions"."outcome" is not distinct from 'answered') = ("client_questions"."answer" is not null))
);--> statement-breakpoint
ALTER TABLE "client_questions" ADD CONSTRAINT "client_questions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_questions" ADD CONSTRAINT "client_questions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_questions" ADD CONSTRAINT "client_questions_closed_by_id_staff_users_id_fk" FOREIGN KEY ("closed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_questions_client_idx" ON "client_questions" USING btree ("client_id","closed_at");--> statement-breakpoint
INSERT INTO "client_questions" ("client_id", "question")
SELECT s."client_id", q FROM "client_agent_state" s, jsonb_array_elements_text(s."questions") q WHERE length(trim(q)) > 0;--> statement-breakpoint
ALTER TABLE "client_agent_state" DROP COLUMN "questions";--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD COLUMN "decision_reason" text;--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD COLUMN "edited_from" jsonb;
