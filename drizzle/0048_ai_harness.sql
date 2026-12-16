CREATE TYPE "public"."ai_harness_status" AS ENUM('running', 'completed', 'stopped_max_steps', 'stopped_budget', 'stopped_loop', 'failed');--> statement-breakpoint
CREATE TYPE "public"."ai_harness_step_kind" AS ENUM('user', 'model', 'tool_call', 'tool_result', 'hook_blocked', 'error');--> statement-breakpoint
CREATE TABLE "ai_harness_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent" text NOT NULL,
	"project_id" uuid,
	"trigger" text NOT NULL,
	"trigger_key" text,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"status" "ai_harness_status" DEFAULT 'running' NOT NULL,
	"steps_used" integer DEFAULT 0 NOT NULL,
	"max_steps" integer NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"final_output" jsonb,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_harness_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"step_index" integer NOT NULL,
	"kind" "ai_harness_step_kind" NOT NULL,
	"tool_name" text,
	"call_id" text,
	"verdict" text,
	"latency_ms" integer,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_runs" ADD COLUMN "cached_input_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_harness_runs" ADD CONSTRAINT "ai_harness_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_harness_steps" ADD CONSTRAINT "ai_harness_steps_run_id_ai_harness_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."ai_harness_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_harness_runs_project_idx" ON "ai_harness_runs" USING btree ("project_id","started_at");--> statement-breakpoint
CREATE INDEX "ai_harness_runs_agent_idx" ON "ai_harness_runs" USING btree ("agent","started_at");--> statement-breakpoint
CREATE INDEX "ai_harness_steps_run_idx" ON "ai_harness_steps" USING btree ("run_id","step_index");