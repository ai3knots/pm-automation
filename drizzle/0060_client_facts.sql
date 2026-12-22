-- What the project agent knows about a client, one fact a row, each with where it came from.
-- A fact that changed is replaced, never overwritten. Plan changes are kept as they happen.
CREATE TABLE "client_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"sources" jsonb NOT NULL,
	"happened_on" date,
	"recorded_by_id" uuid,
	"confirmed_by_id" uuid,
	"confirmed_at" timestamp with time zone,
	"replaced_by_id" uuid,
	"ended_at" timestamp with time zone,
	"ended_by_id" uuid,
	"ended_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_facts_text_present" CHECK (length(trim("client_facts"."text")) > 0),
	CONSTRAINT "client_facts_has_source" CHECK (jsonb_array_length("client_facts"."sources") > 0),
	CONSTRAINT "client_facts_confirmed_complete" CHECK (("client_facts"."confirmed_by_id" is null) = ("client_facts"."confirmed_at" is null)),
	CONSTRAINT "client_facts_replaced_is_ended" CHECK ("client_facts"."replaced_by_id" is null or "client_facts"."ended_at" is not null)
);--> statement-breakpoint
CREATE TABLE "client_plan_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"change" text NOT NULL,
	"what" text NOT NULL,
	"why" text,
	"by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "client_facts" ADD CONSTRAINT "client_facts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_facts" ADD CONSTRAINT "client_facts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_facts" ADD CONSTRAINT "client_facts_recorded_by_id_staff_users_id_fk" FOREIGN KEY ("recorded_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_facts" ADD CONSTRAINT "client_facts_confirmed_by_id_staff_users_id_fk" FOREIGN KEY ("confirmed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_facts" ADD CONSTRAINT "client_facts_replaced_by_id_client_facts_id_fk" FOREIGN KEY ("replaced_by_id") REFERENCES "public"."client_facts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_facts" ADD CONSTRAINT "client_facts_ended_by_id_staff_users_id_fk" FOREIGN KEY ("ended_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_plan_changes" ADD CONSTRAINT "client_plan_changes_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_plan_changes" ADD CONSTRAINT "client_plan_changes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_plan_changes" ADD CONSTRAINT "client_plan_changes_by_id_staff_users_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_facts_client_idx" ON "client_facts" USING btree ("client_id","ended_at");--> statement-breakpoint
CREATE INDEX "client_plan_changes_client_idx" ON "client_plan_changes" USING btree ("client_id","created_at");
