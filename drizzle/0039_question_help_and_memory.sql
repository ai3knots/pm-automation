CREATE TABLE "brief_question_help" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brief_type" "brief_type" NOT NULL,
	"field" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"drafted_by_ai" boolean DEFAULT false NOT NULL,
	"approved_by_id" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brief_question_help_status" CHECK ("brief_question_help"."status" in ('draft', 'approved')),
	CONSTRAINT "brief_question_help_approval_complete" CHECK (("brief_question_help"."status" = 'approved') = ("brief_question_help"."approved_by_id" is not null and "brief_question_help"."approved_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "client_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"source_project_id" uuid,
	"source_session_id" uuid,
	"note" text NOT NULL,
	"approved_by_id" uuid NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_memories_removal_complete" CHECK (("client_memories"."removed_at" is null) = ("client_memories"."removed_by_id" is null))
);
--> statement-breakpoint
ALTER TABLE "agent_proposals" ADD COLUMN "ai_note" text;--> statement-breakpoint
ALTER TABLE "brief_question_help" ADD CONSTRAINT "brief_question_help_approved_by_id_staff_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_memories" ADD CONSTRAINT "client_memories_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_memories" ADD CONSTRAINT "client_memories_source_project_id_projects_id_fk" FOREIGN KEY ("source_project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_memories" ADD CONSTRAINT "client_memories_source_session_id_agent_sessions_id_fk" FOREIGN KEY ("source_session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_memories" ADD CONSTRAINT "client_memories_approved_by_id_staff_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_memories" ADD CONSTRAINT "client_memories_removed_by_id_staff_users_id_fk" FOREIGN KEY ("removed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brief_question_help_unique" ON "brief_question_help" USING btree ("brief_type","field");--> statement-breakpoint
CREATE INDEX "client_memories_client_idx" ON "client_memories" USING btree ("client_id","expires_at");