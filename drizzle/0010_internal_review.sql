CREATE TYPE "public"."review_kind" AS ENUM('submitted', 'approved', 'returned', 'sent_to_client');--> statement-breakpoint
CREATE TABLE "version_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "version_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"version_id" uuid NOT NULL,
	"kind" "review_kind" NOT NULL,
	"actor_id" uuid NOT NULL,
	"comment" text,
	"checks" jsonb,
	"override_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "version_events" ADD CONSTRAINT "version_events_version_id_deliverable_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."deliverable_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "version_events" ADD CONSTRAINT "version_events_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "version_events_version_idx" ON "version_events" USING btree ("version_id","sequence");