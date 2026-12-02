CREATE TYPE "public"."complimentary_kind" AS ENUM('approved', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."revision_path" AS ENUM('author', 'team_assisted');--> statement-breakpoint
CREATE TABLE "complimentary_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "complimentary_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"deliverable_id" uuid NOT NULL,
	"round_event_id" uuid,
	"kind" "complimentary_kind" NOT NULL,
	"withdraws_id" uuid,
	"actor_id" uuid NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "revision_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer GENERATED ALWAYS AS IDENTITY (sequence name "revision_items_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"event_id" uuid NOT NULL,
	"description" text NOT NULL,
	"status" "task_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deliverables" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "deliverables" ADD COLUMN "revision_path" "revision_path";--> statement-breakpoint
ALTER TABLE "complimentary_events" ADD CONSTRAINT "complimentary_events_deliverable_id_deliverables_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "public"."deliverables"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complimentary_events" ADD CONSTRAINT "complimentary_events_round_event_id_version_events_id_fk" FOREIGN KEY ("round_event_id") REFERENCES "public"."version_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complimentary_events" ADD CONSTRAINT "complimentary_events_withdraws_id_complimentary_events_id_fk" FOREIGN KEY ("withdraws_id") REFERENCES "public"."complimentary_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complimentary_events" ADD CONSTRAINT "complimentary_events_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_items" ADD CONSTRAINT "revision_items_event_id_version_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."version_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "complimentary_events_deliverable_idx" ON "complimentary_events" USING btree ("deliverable_id");--> statement-breakpoint
CREATE UNIQUE INDEX "complimentary_events_one_withdrawal" ON "complimentary_events" USING btree ("withdraws_id");--> statement-breakpoint
CREATE INDEX "revision_items_event_idx" ON "revision_items" USING btree ("event_id");--> statement-breakpoint
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_plan_id_project_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."project_plans"("id") ON DELETE restrict ON UPDATE no action;