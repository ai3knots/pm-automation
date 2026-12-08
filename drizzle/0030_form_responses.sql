CREATE TABLE "form_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form" "brief_type" NOT NULL,
	"response_id" text NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"email" text,
	"project_id" uuid,
	"answers" jsonb NOT NULL,
	"unread" text[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_responses_response_id_unique" UNIQUE("response_id")
);
--> statement-breakpoint
CREATE TABLE "form_secrets" (
	"form_response_id" uuid PRIMARY KEY NOT NULL,
	"questions" text[] NOT NULL,
	"sealed" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_secrets" ADD CONSTRAINT "form_secrets_form_response_id_form_responses_id_fk" FOREIGN KEY ("form_response_id") REFERENCES "public"."form_responses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_responses_project_idx" ON "form_responses" USING btree ("project_id","submitted_at");