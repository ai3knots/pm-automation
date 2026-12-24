-- How what a client agreed to differs from their plans.
CREATE TABLE "agreed_services" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"removed" text[] DEFAULT '{}'::text[] NOT NULL,
	"added" text[] DEFAULT '{}'::text[] NOT NULL,
	"reason" text NOT NULL,
	"changed_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agreed_services" ADD CONSTRAINT "agreed_services_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreed_services" ADD CONSTRAINT "agreed_services_changed_by_id_staff_users_id_fk" FOREIGN KEY ("changed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;
