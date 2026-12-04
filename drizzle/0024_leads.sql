CREATE TYPE "public"."lead_event_kind" AS ENUM('created', 'updated', 'assigned', 'closed', 'reopened');--> statement-breakpoint
CREATE TYPE "public"."lead_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TABLE "lead_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "lead_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"client_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"kind" "lead_event_kind" NOT NULL,
	"summary" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
-- Everyone already recorded is a paying client. Only people added from now on start open.
ALTER TABLE "clients" ADD COLUMN "status" "lead_status" DEFAULT 'closed' NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ALTER COLUMN "status" SET DEFAULT 'open';--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "closed_by_id" uuid;--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_events_client_idx" ON "lead_events" USING btree ("client_id","sequence");--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_owner_id_staff_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_closed_by_id_staff_users_id_fk" FOREIGN KEY ("closed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clients_email_unique" ON "clients" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "clients_owner_idx" ON "clients" USING btree ("owner_id");--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_open_not_closed" CHECK ("clients"."status" = 'closed' or ("clients"."closed_at" is null and "clients"."closed_by_id" is null));--> statement-breakpoint
-- A lead's history is never edited or deleted.
CREATE TRIGGER lead_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON lead_events
  FOR EACH ROW EXECUTE FUNCTION reject_history_change();
--> statement-breakpoint
CREATE TRIGGER lead_events_no_truncate
  BEFORE TRUNCATE ON lead_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_history_change();
