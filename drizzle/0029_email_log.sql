CREATE TYPE "public"."email_state" AS ENUM('sent', 'failed', 'bounced', 'received', 'unmatched', 'bounce_notice');--> statement-breakpoint
CREATE TABLE "emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state" "email_state" NOT NULL,
	"address" text NOT NULL,
	"subject" text NOT NULL,
	"body" text,
	"held_back" text,
	"message_id" text NOT NULL,
	"in_reply_to" text,
	"sender_verified" boolean,
	"automatic" boolean DEFAULT false NOT NULL,
	"client_id" uuid,
	"project_id" uuid,
	"mailbox_uid" integer,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "emails_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "emails_project_idx" ON "emails" USING btree ("project_id","occurred_at");--> statement-breakpoint
CREATE INDEX "emails_client_idx" ON "emails" USING btree ("client_id","occurred_at");--> statement-breakpoint
CREATE INDEX "emails_address_idx" ON "emails" USING btree ("address");