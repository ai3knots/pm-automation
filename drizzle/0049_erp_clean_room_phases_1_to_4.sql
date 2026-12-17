CREATE TYPE "public"."access_scope" AS ENUM('own', 'assigned', 'downline', 'all');--> statement-breakpoint
CREATE TYPE "public"."deal_handoff_status" AS ENUM('not_required', 'pending_pm', 'assigned', 'provisioned');--> statement-breakpoint
CREATE TYPE "public"."deal_kind" AS ENUM('front_sale', 'upsell', 'renewal');--> statement-breakpoint
CREATE TYPE "public"."deal_status" AS ENUM('draft', 'closed_won', 'cancelled', 'void');--> statement-breakpoint
CREATE TYPE "public"."lead_channel" AS ENUM('google_ads', 'meta_ads', 'organic', 'referral', 'inbound_call', 'outbound', 'partner', 'import', 'other');--> statement-breakpoint
CREATE TYPE "public"."lead_stage" AS ENUM('new', 'contacted', 'qualified', 'proposal_sent', 'negotiating', 'follow_up', 'won', 'lost', 'unqualified');--> statement-breakpoint
CREATE TYPE "public"."notification_kind" AS ENUM('mention', 'task_assigned', 'pm_handoff', 'payment_approval', 'ai_escalation', 'ai_proposal', 'mailbox_error');--> statement-breakpoint
CREATE TYPE "public"."payment_approval_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."payment_doc_type" AS ENUM('invoice', 'contract', 'receipt', 'refund_proof', 'chargeback_evidence', 'other');--> statement-breakpoint
CREATE TYPE "public"."payment_kind" AS ENUM('front_sale', 'upsell', 'installment_scheduled', 'refund', 'chargeback', 'expense');--> statement-breakpoint
CREATE TYPE "public"."payment_processor_type" AS ENUM('card', 'bank_transfer', 'wallet', 'check', 'other');--> statement-breakpoint
CREATE TYPE "public"."sales_team" AS ENUM('front_sales', 'upsales');--> statement-breakpoint
CREATE TYPE "public"."split_role" AS ENUM('front_seller', 'closer', 'upseller', 'pm', 'am', 'head_override');--> statement-breakpoint
CREATE TYPE "public"."target_metric" AS ENUM('net_cash_collected', 'gross_closed_deals', 'deal_count');--> statement-breakpoint
CREATE TYPE "public"."target_scope" AS ENUM('individual', 'team', 'brand', 'company');--> statement-breakpoint
ALTER TYPE "public"."lead_event_kind" ADD VALUE 'stage_changed' BEFORE 'assigned';--> statement-breakpoint
ALTER TYPE "public"."lead_event_kind" ADD VALUE 'claimed' BEFORE 'closed';--> statement-breakpoint
ALTER TYPE "public"."lead_event_kind" ADD VALUE 'released' BEFORE 'closed';--> statement-breakpoint
ALTER TYPE "public"."lead_event_kind" ADD VALUE 'imported';--> statement-breakpoint
ALTER TYPE "public"."plan_category" ADD VALUE 'design';--> statement-breakpoint
ALTER TYPE "public"."plan_category" ADD VALUE 'audio';--> statement-breakpoint
ALTER TYPE "public"."plan_category" ADD VALUE 'web';--> statement-breakpoint
ALTER TYPE "public"."plan_category" ADD VALUE 'pr';--> statement-breakpoint
ALTER TYPE "public"."plan_category" ADD VALUE 'other';--> statement-breakpoint
CREATE TABLE "brands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"color" text,
	"default_mail_account_id" uuid,
	"email_signature" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deal_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "deal_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"deal_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"changes" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deal_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deal_id" uuid NOT NULL,
	"plan_code" "plan_code",
	"name" text NOT NULL,
	"category" "plan_category" NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"line_total_cents" integer NOT NULL,
	"inclusions" text[] DEFAULT '{}'::text[] NOT NULL,
	"starts_on" date,
	"included_with_item_id" uuid,
	"project_plan_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deal_items_math" CHECK ("deal_items"."unit_price_cents" >= 0 and "deal_items"."quantity" >= 1 and "deal_items"."line_total_cents" = "deal_items"."unit_price_cents" * "deal_items"."quantity"),
	CONSTRAINT "deal_items_complimentary_free" CHECK ("deal_items"."included_with_item_id" is null or "deal_items"."line_total_cents" = 0)
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deal_number" text NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"brand_id" uuid NOT NULL,
	"kind" "deal_kind" NOT NULL,
	"title" text NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"subtotal_cents" integer NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"discount_reason" text,
	"gross_amount_cents" integer NOT NULL,
	"status" "deal_status" DEFAULT 'closed_won' NOT NULL,
	"primary_seller_id" uuid NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by_id" uuid NOT NULL,
	"handoff_status" "deal_handoff_status" DEFAULT 'pending_pm' NOT NULL,
	"assigned_pm_id" uuid,
	"assigned_am_id" uuid,
	"onboarding_draft" jsonb,
	"handoff_response_id" uuid,
	"pitch_block_override_reason" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deals_currency_usd" CHECK ("deals"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "deals_amounts_non_negative" CHECK ("deals"."subtotal_cents" >= 0 and "deals"."discount_cents" >= 0 and "deals"."gross_amount_cents" >= 0),
	CONSTRAINT "deals_gross_exact" CHECK ("deals"."gross_amount_cents" = "deals"."subtotal_cents" - "deals"."discount_cents"),
	CONSTRAINT "deals_upsell_has_project" CHECK ("deals"."kind" <> 'upsell' or "deals"."project_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "email_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"brand_id" uuid,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "export_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"format" text NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"row_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_batch_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"raw_data" jsonb NOT NULL,
	"normalized_data" jsonb,
	"status" text NOT NULL,
	"errors" text[] DEFAULT '{}'::text[] NOT NULL,
	"matched_client_id" uuid,
	"created_entity_id" uuid
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" text NOT NULL,
	"file_name" text NOT NULL,
	"storage_name" text NOT NULL,
	"uploaded_by_id" uuid NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"column_mapping" jsonb,
	"value_mappings" jsonb,
	"duplicate_policy" text DEFAULT 'skip' NOT NULL,
	"summary_counts" jsonb,
	"committed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ip_allowlist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"cidr" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"channel" text DEFAULT 'note' NOT NULL,
	"next_follow_up_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "lead_notes_body_present" CHECK (length(trim("lead_notes"."body")) > 0)
);
--> statement-breakpoint
CREATE TABLE "lead_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"channel" "lead_channel" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"display_name" text NOT NULL,
	"purpose" text NOT NULL,
	"brand_id" uuid,
	"owner_staff_id" uuid,
	"provider" text DEFAULT 'gmail_imap' NOT NULL,
	"imap_host" text NOT NULL,
	"imap_port" integer DEFAULT 993 NOT NULL,
	"smtp_host" text NOT NULL,
	"smtp_port" integer DEFAULT 465 NOT NULL,
	"smtp_secure" boolean DEFAULT true NOT NULL,
	"trusted_auth_host" text DEFAULT 'mx.google.com' NOT NULL,
	"credentials_sealed" text NOT NULL,
	"uid_validity" integer,
	"last_synced_uid" integer,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"paused_until" timestamp with time zone,
	"can_send" boolean DEFAULT true NOT NULL,
	"can_sync" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipient_id" uuid NOT NULL,
	"actor_id" uuid,
	"actor_type" text DEFAULT 'system' NOT NULL,
	"kind" "notification_kind" NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"href" text NOT NULL,
	"entity_type" text,
	"entity_id" uuid,
	"dedupe_key" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deal_id" uuid NOT NULL,
	"payment_id" uuid,
	"doc_type" "payment_doc_type" NOT NULL,
	"document_number" text,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"storage_name" text NOT NULL,
	"uploaded_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by_id" uuid,
	CONSTRAINT "payment_documents_storage_name_unique" UNIQUE("storage_name"),
	CONSTRAINT "payment_documents_size_positive" CHECK ("payment_documents"."size_bytes" > 0),
	CONSTRAINT "payment_documents_removal_whole" CHECK (("payment_documents"."removed_at" is null) = ("payment_documents"."removed_by_id" is null))
);
--> statement-breakpoint
CREATE TABLE "payment_modes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"processor_type" "payment_processor_type" NOT NULL,
	"brand_id" uuid,
	"default_fee_bps" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_modes_fee_bps" CHECK ("payment_modes"."default_fee_bps" >= 0 and "payment_modes"."default_fee_bps" <= 10000)
);
--> statement-breakpoint
CREATE TABLE "payment_splits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"role_at_sale" "split_role" NOT NULL,
	"share_bps" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_splits_bps_valid" CHECK ("payment_splits"."share_bps" > 0 and "payment_splits"."share_bps" <= 10000),
	CONSTRAINT "payment_splits_cents_valid" CHECK ("payment_splits"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "payments_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"deal_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"kind" "payment_kind" NOT NULL,
	"amount_cents" integer NOT NULL,
	"processor_fee_cents" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"payment_mode_id" uuid,
	"external_ref" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"due_date" date,
	"fulfills_payment_id" uuid,
	"reverses_payment_id" uuid,
	"notes" text,
	"recorded_by_id" uuid NOT NULL,
	"approval_status" "payment_approval_status" DEFAULT 'pending' NOT NULL,
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount_cents" > 0),
	CONSTRAINT "payments_fee_non_negative" CHECK ("payments"."processor_fee_cents" >= 0),
	CONSTRAINT "payments_scheduled_shape" CHECK (("payments"."kind" = 'installment_scheduled') = ("payments"."due_date" is not null)),
	CONSTRAINT "payments_mode_required_for_cash" CHECK ("payments"."kind" = 'installment_scheduled' or "payments"."payment_mode_id" is not null),
	CONSTRAINT "payments_reversal_kind" CHECK ("payments"."reverses_payment_id" is null or "payments"."kind" in ('refund', 'chargeback')),
	CONSTRAINT "payments_decision_complete" CHECK (case "payments"."approval_status"::text when 'pending' then "payments"."decided_by_id" is null and "payments"."decided_at" is null else "payments"."decided_by_id" is not null and "payments"."decided_at" is not null end)
);
--> statement-breakpoint
CREATE TABLE "qa_chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tool_summary" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"harness_run_id" uuid,
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "qa_chat_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"project_id" uuid,
	"created_by_id" uuid NOT NULL,
	"title" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" uuid NOT NULL,
	"capability" text NOT NULL,
	"scope" "access_scope" NOT NULL,
	CONSTRAINT "role_permissions_role_id_capability_pk" PRIMARY KEY("role_id","capability")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_system_admin" boolean DEFAULT false NOT NULL,
	"can_be_pm" boolean DEFAULT false NOT NULL,
	"can_be_am" boolean DEFAULT false NOT NULL,
	"in_production_pool" boolean DEFAULT false NOT NULL,
	"bypass_ip_allowlist" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" "target_scope" NOT NULL,
	"staff_id" uuid,
	"team" "sales_team",
	"brand_id" uuid,
	"metric" "target_metric" DEFAULT 'net_cash_collected' NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"target_value" integer NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_targets_dates" CHECK ("sales_targets"."period_end" >= "sales_targets"."period_start"),
	CONSTRAINT "sales_targets_non_negative" CHECK ("sales_targets"."target_value" >= 0),
	CONSTRAINT "sales_targets_scope_shape" CHECK (case "sales_targets"."scope"::text when 'individual' then "sales_targets"."staff_id" is not null when 'team' then "sales_targets"."team" is not null and "sales_targets"."staff_id" is null when 'brand' then "sales_targets"."brand_id" is not null and "sales_targets"."staff_id" is null when 'company' then "sales_targets"."staff_id" is null and "sales_targets"."team" is null and "sales_targets"."brand_id" is null end)
);
--> statement-breakpoint
CREATE TABLE "saved_grid_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grid" text NOT NULL,
	"name" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"is_shared" boolean DEFAULT false NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"columns" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "security_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" integer GENERATED ALWAYS AS IDENTITY (sequence name "security_audit_logs_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"event" text NOT NULL,
	"actor_id" uuid,
	"target_type" text,
	"target_id" uuid,
	"ip_address" text,
	"user_agent" text,
	"summary" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "security_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"ip_allowlist_enabled" boolean DEFAULT false NOT NULL,
	"updated_by_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_settings_one_row" CHECK ("security_settings"."id")
);
--> statement-breakpoint
CREATE TABLE "staff_secondary_managers" (
	"staff_id" uuid NOT NULL,
	"manager_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_secondary_managers_staff_id_manager_id_pk" PRIMARY KEY("staff_id","manager_id"),
	CONSTRAINT "staff_secondary_not_self" CHECK ("staff_secondary_managers"."staff_id" <> "staff_secondary_managers"."manager_id")
);
--> statement-breakpoint
CREATE TABLE "staff_user_roles" (
	"staff_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_user_roles_staff_id_role_id_pk" PRIMARY KEY("staff_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "task_checklists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"title" text NOT NULL,
	"position" text NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by_id" uuid,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_checklists_title_present" CHECK (length(trim("task_checklists"."title")) > 0),
	CONSTRAINT "task_checklists_completion_whole" CHECK (("task_checklists"."completed_at" is null) = ("task_checklists"."completed_by_id" is null))
);
--> statement-breakpoint
ALTER TABLE "staff_users" DROP CONSTRAINT "staff_users_department_matches_role";--> statement-breakpoint
ALTER TABLE "ai_runs" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "project_plans" ALTER COLUMN "plan_code" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "project_plans" ALTER COLUMN "list_price_min_cents" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "project_plans" ALTER COLUMN "list_price_max_cents" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_users" ALTER COLUMN "role" SET DEFAULT 'employee';--> statement-breakpoint
ALTER TABLE "ai_harness_runs" ADD COLUMN "client_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_harness_runs" ADD COLUMN "actor_staff_id" uuid;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "lead_stage" "lead_stage" DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "brand_id" uuid;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "source_id" uuid;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "gclid" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "keyword" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "campaign" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "utm_source" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "utm_medium" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "landing_page" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "next_follow_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "last_contacted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "lost_reason" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "pool_entered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN "mail_account_id" uuid;--> statement-breakpoint
ALTER TABLE "lead_events" ADD COLUMN "changes" jsonb;--> statement-breakpoint
ALTER TABLE "project_members" ADD COLUMN "added_by_id" uuid;--> statement-breakpoint
ALTER TABLE "project_plans" ADD COLUMN "deal_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "brand_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "archived_by_id" uuid;--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "managed_departments" "department"[] DEFAULT '{}'::department[] NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "bypass_ip_allowlist" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "last_login_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "description_doc" jsonb;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "position" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "archived_by_id" uuid;--> statement-breakpoint
ALTER TABLE "deal_events" ADD CONSTRAINT "deal_events_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_events" ADD CONSTRAINT "deal_events_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_items" ADD CONSTRAINT "deal_items_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_items" ADD CONSTRAINT "deal_items_included_with_item_id_deal_items_id_fk" FOREIGN KEY ("included_with_item_id") REFERENCES "public"."deal_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_items" ADD CONSTRAINT "deal_items_project_plan_id_project_plans_id_fk" FOREIGN KEY ("project_plan_id") REFERENCES "public"."project_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_primary_seller_id_staff_users_id_fk" FOREIGN KEY ("primary_seller_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_closed_by_id_staff_users_id_fk" FOREIGN KEY ("closed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_assigned_pm_id_staff_users_id_fk" FOREIGN KEY ("assigned_pm_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_assigned_am_id_staff_users_id_fk" FOREIGN KEY ("assigned_am_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_handoff_response_id_handoff_responses_id_fk" FOREIGN KEY ("handoff_response_id") REFERENCES "public"."handoff_responses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_templates" ADD CONSTRAINT "email_templates_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_logs" ADD CONSTRAINT "export_logs_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch_rows" ADD CONSTRAINT "import_batch_rows_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch_rows" ADD CONSTRAINT "import_batch_rows_matched_client_id_clients_id_fk" FOREIGN KEY ("matched_client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_uploaded_by_id_staff_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ip_allowlist_entries" ADD CONSTRAINT "ip_allowlist_entries_created_by_id_staff_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_author_id_staff_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_owner_staff_id_staff_users_id_fk" FOREIGN KEY ("owner_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_id_staff_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."staff_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_documents" ADD CONSTRAINT "payment_documents_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_documents" ADD CONSTRAINT "payment_documents_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_documents" ADD CONSTRAINT "payment_documents_uploaded_by_id_staff_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_documents" ADD CONSTRAINT "payment_documents_removed_by_id_staff_users_id_fk" FOREIGN KEY ("removed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_modes" ADD CONSTRAINT "payment_modes_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_splits" ADD CONSTRAINT "payment_splits_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_splits" ADD CONSTRAINT "payment_splits_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_payment_mode_id_payment_modes_id_fk" FOREIGN KEY ("payment_mode_id") REFERENCES "public"."payment_modes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_fulfills_payment_id_payments_id_fk" FOREIGN KEY ("fulfills_payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_reverses_payment_id_payments_id_fk" FOREIGN KEY ("reverses_payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_id_staff_users_id_fk" FOREIGN KEY ("recorded_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_decided_by_id_staff_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_chat_messages" ADD CONSTRAINT "qa_chat_messages_thread_id_qa_chat_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."qa_chat_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_chat_messages" ADD CONSTRAINT "qa_chat_messages_harness_run_id_ai_harness_runs_id_fk" FOREIGN KEY ("harness_run_id") REFERENCES "public"."ai_harness_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_chat_messages" ADD CONSTRAINT "qa_chat_messages_author_id_staff_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_chat_threads" ADD CONSTRAINT "qa_chat_threads_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_chat_threads" ADD CONSTRAINT "qa_chat_threads_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_chat_threads" ADD CONSTRAINT "qa_chat_threads_created_by_id_staff_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_created_by_id_staff_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_grid_views" ADD CONSTRAINT "saved_grid_views_owner_id_staff_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."staff_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_audit_logs" ADD CONSTRAINT "security_audit_logs_actor_id_staff_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_settings" ADD CONSTRAINT "security_settings_updated_by_id_staff_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_secondary_managers" ADD CONSTRAINT "staff_secondary_managers_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_secondary_managers" ADD CONSTRAINT "staff_secondary_managers_manager_id_staff_users_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."staff_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_user_roles" ADD CONSTRAINT "staff_user_roles_staff_id_staff_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_user_roles" ADD CONSTRAINT "staff_user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_checklists" ADD CONSTRAINT "task_checklists_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_checklists" ADD CONSTRAINT "task_checklists_completed_by_id_staff_users_id_fk" FOREIGN KEY ("completed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_checklists" ADD CONSTRAINT "task_checklists_created_by_id_staff_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brands_slug_unique" ON "brands" USING btree (lower("slug"));--> statement-breakpoint
CREATE INDEX "deal_events_deal_idx" ON "deal_events" USING btree ("deal_id","sequence");--> statement-breakpoint
CREATE INDEX "deal_items_deal_idx" ON "deal_items" USING btree ("deal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deal_items_project_plan_unique" ON "deal_items" USING btree ("project_plan_id") WHERE "deal_items"."project_plan_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "deals_number_unique" ON "deals" USING btree ("deal_number");--> statement-breakpoint
CREATE UNIQUE INDEX "deals_id_client_unique" ON "deals" USING btree ("id","client_id");--> statement-breakpoint
CREATE INDEX "deals_client_idx" ON "deals" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "deals_project_idx" ON "deals" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "deals_handoff_queue_idx" ON "deals" USING btree ("handoff_status","closed_at");--> statement-breakpoint
CREATE INDEX "deals_closed_at_idx" ON "deals" USING btree ("closed_at","brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "email_templates_slug_brand_unique" ON "email_templates" USING btree (lower("slug"),"brand_id");--> statement-breakpoint
CREATE INDEX "export_logs_actor_idx" ON "export_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "import_batch_rows_batch_idx" ON "import_batch_rows" USING btree ("batch_id","row_number");--> statement-breakpoint
CREATE INDEX "import_batches_uploader_idx" ON "import_batches" USING btree ("uploaded_by_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ip_allowlist_cidr_unique" ON "ip_allowlist_entries" USING btree ("cidr");--> statement-breakpoint
CREATE INDEX "lead_notes_client_idx" ON "lead_notes" USING btree ("client_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lead_sources_slug_unique" ON "lead_sources" USING btree (lower("slug"));--> statement-breakpoint
CREATE UNIQUE INDEX "mail_accounts_address_unique" ON "mail_accounts" USING btree (lower("address"));--> statement-breakpoint
CREATE UNIQUE INDEX "mail_accounts_one_default" ON "mail_accounts" USING btree ("is_default") WHERE "mail_accounts"."is_default" = true;--> statement-breakpoint
CREATE INDEX "notifications_recipient_unread_idx" ON "notifications" USING btree ("recipient_id","created_at") WHERE "notifications"."read_at" is null;--> statement-breakpoint
CREATE INDEX "notifications_recipient_created_idx" ON "notifications" USING btree ("recipient_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_recipient_dedupe_unique" ON "notifications" USING btree ("recipient_id","dedupe_key") WHERE "notifications"."dedupe_key" is not null;--> statement-breakpoint
CREATE INDEX "payment_documents_deal_idx" ON "payment_documents" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "payment_documents_payment_idx" ON "payment_documents" USING btree ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_modes_slug_unique" ON "payment_modes" USING btree (lower("slug"));--> statement-breakpoint
CREATE UNIQUE INDEX "payment_splits_payment_staff_unique" ON "payment_splits" USING btree ("payment_id","staff_id");--> statement-breakpoint
CREATE INDEX "payment_splits_staff_idx" ON "payment_splits" USING btree ("staff_id","payment_id");--> statement-breakpoint
CREATE INDEX "payments_deal_idx" ON "payments" USING btree ("deal_id","approval_status","kind");--> statement-breakpoint
CREATE INDEX "payments_client_idx" ON "payments" USING btree ("client_id","occurred_at");--> statement-breakpoint
CREATE INDEX "payments_approval_queue_idx" ON "payments" USING btree ("approval_status","created_at");--> statement-breakpoint
CREATE INDEX "payments_occurred_idx" ON "payments" USING btree ("occurred_at","approval_status","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_idempotency_unique" ON "payments" USING btree ("idempotency_key") WHERE "payments"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_mode_ref_unique" ON "payments" USING btree ("payment_mode_id",lower("external_ref")) WHERE "payments"."external_ref" is not null and "payments"."approval_status" <> 'rejected';--> statement-breakpoint
CREATE INDEX "qa_chat_messages_thread_idx" ON "qa_chat_messages" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "qa_chat_threads_scope_idx" ON "qa_chat_threads" USING btree ("client_id","project_id","updated_at");--> statement-breakpoint
CREATE INDEX "qa_chat_threads_creator_idx" ON "qa_chat_threads" USING btree ("created_by_id","updated_at");--> statement-breakpoint
CREATE INDEX "role_permissions_capability_idx" ON "role_permissions" USING btree ("capability");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_slug_unique" ON "roles" USING btree (lower("slug"));--> statement-breakpoint
CREATE UNIQUE INDEX "roles_name_unique" ON "roles" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "sales_targets_period_idx" ON "sales_targets" USING btree ("period_start","period_end","scope");--> statement-breakpoint
CREATE INDEX "saved_grid_views_grid_owner_idx" ON "saved_grid_views" USING btree ("grid","owner_id");--> statement-breakpoint
CREATE INDEX "security_audit_logs_created_idx" ON "security_audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "security_audit_logs_actor_idx" ON "security_audit_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "security_audit_logs_target_idx" ON "security_audit_logs" USING btree ("target_id","created_at");--> statement-breakpoint
CREATE INDEX "staff_secondary_managers_mgr_idx" ON "staff_secondary_managers" USING btree ("manager_id");--> statement-breakpoint
CREATE INDEX "staff_user_roles_role_idx" ON "staff_user_roles" USING btree ("role_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_user_roles_one_primary" ON "staff_user_roles" USING btree ("staff_id") WHERE "staff_user_roles"."is_primary" = true;--> statement-breakpoint
CREATE INDEX "task_checklists_task_pos_idx" ON "task_checklists" USING btree ("task_id","position");--> statement-breakpoint
ALTER TABLE "ai_harness_runs" ADD CONSTRAINT "ai_harness_runs_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_harness_runs" ADD CONSTRAINT "ai_harness_runs_actor_staff_id_staff_users_id_fk" FOREIGN KEY ("actor_staff_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_source_id_lead_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."lead_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_mail_account_id_mail_accounts_id_fk" FOREIGN KEY ("mail_account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_added_by_id_staff_users_id_fk" FOREIGN KEY ("added_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_plans" ADD CONSTRAINT "project_plans_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_archived_by_id_staff_users_id_fk" FOREIGN KEY ("archived_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_archived_by_id_staff_users_id_fk" FOREIGN KEY ("archived_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clients_open_pool_idx" ON "clients" USING btree ("pool_entered_at","brand_id") WHERE "clients"."status" = 'open' and "clients"."owner_id" is null and "clients"."lead_stage" not in ('lost', 'unqualified');--> statement-breakpoint
CREATE INDEX "clients_followup_idx" ON "clients" USING btree ("owner_id","next_follow_up_at") WHERE "clients"."status" = 'open' and "clients"."next_follow_up_at" is not null;--> statement-breakpoint
CREATE INDEX "staff_users_reports_to_idx" ON "staff_users" USING btree ("reports_to_id") WHERE "staff_users"."reports_to_id" is not null;--> statement-breakpoint
CREATE INDEX "tasks_project_stage_pos_idx" ON "tasks" USING btree ("project_id","stage","position");--> statement-breakpoint
CREATE INDEX "tasks_project_active_idx" ON "tasks" USING btree ("project_id","stage") WHERE "tasks"."archived_at" is null;--> statement-breakpoint
UPDATE "clients" SET "lead_stage" = 'won' WHERE "status" = 'closed';--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_status_stage_match" CHECK (("clients"."status" = 'closed' and "clients"."lead_stage" = 'won') or ("clients"."status" = 'open' and "clients"."lead_stage" <> 'won'));--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_lost_reason_stage" CHECK ("clients"."lead_stage" = 'lost' or "clients"."lost_reason" is null);--> statement-breakpoint
ALTER TABLE "project_plans" ADD CONSTRAINT "project_plans_catalog_or_custom" CHECK (("project_plans"."plan_code" is not null and "project_plans"."list_price_min_cents" is not null and "project_plans"."list_price_max_cents" is not null) or ("project_plans"."plan_code" is null and "project_plans"."list_price_min_cents" is null and "project_plans"."list_price_max_cents" is null));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_archive_is_whole" CHECK (("projects"."archived_at" is null) = ("projects"."archived_by_id" is null));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_archive_is_whole" CHECK (("tasks"."archived_at" is null) = ("tasks"."archived_by_id" is null));
--> statement-breakpoint
ALTER TABLE "brands" ADD CONSTRAINT "brands_default_mail_account_id_mail_accounts_id_fk" FOREIGN KEY ("default_mail_account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

-- Append-only immutability triggers for audit logs (reuses reject_append_only_mutation if present, or defines it idempotently)
CREATE OR REPLACE FUNCTION reject_append_only_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% is forbidden)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER security_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON "security_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();--> statement-breakpoint
CREATE TRIGGER security_audit_logs_no_truncate
  BEFORE TRUNCATE ON "security_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();--> statement-breakpoint

CREATE TRIGGER deal_events_append_only
  BEFORE UPDATE OR DELETE ON "deal_events"
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();--> statement-breakpoint
CREATE TRIGGER deal_events_no_truncate
  BEFORE TRUNCATE ON "deal_events"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_append_only_mutation();--> statement-breakpoint

-- Immutable payments ledger trigger: allows one-way pending -> approved|rejected and one-time project_id backfill.
CREATE OR REPLACE FUNCTION payments_enforce_immutability() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'payments is immutable (% is forbidden)', TG_OP;
  END IF;
  IF NEW.deal_id IS DISTINCT FROM OLD.deal_id
    OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
    OR NEW.processor_fee_cents IS DISTINCT FROM OLD.processor_fee_cents
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.payment_mode_id IS DISTINCT FROM OLD.payment_mode_id
    OR NEW.external_ref IS DISTINCT FROM OLD.external_ref
    OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
    OR NEW.due_date IS DISTINCT FROM OLD.due_date
    OR NEW.fulfills_payment_id IS DISTINCT FROM OLD.fulfills_payment_id
    OR NEW.reverses_payment_id IS DISTINCT FROM OLD.reverses_payment_id
    OR NEW.recorded_by_id IS DISTINCT FROM OLD.recorded_by_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'payments financial fields are immutable once recorded';
  END IF;
  IF NEW.project_id IS DISTINCT FROM OLD.project_id AND OLD.project_id IS NOT NULL THEN
    RAISE EXCEPTION 'payments.project_id cannot be changed once set';
  END IF;
  IF NEW.approval_status IS DISTINCT FROM OLD.approval_status THEN
    IF OLD.approval_status <> 'pending' THEN
      RAISE EXCEPTION 'payments.approval_status cannot change after decision (% -> %)', OLD.approval_status, NEW.approval_status;
    END IF;
  ELSIF OLD.approval_status <> 'pending' AND (NEW.decided_by_id IS DISTINCT FROM OLD.decided_by_id OR NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.decision_note IS DISTINCT FROM OLD.decision_note) THEN
    RAISE EXCEPTION 'payments decision metadata is immutable after decision';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER payments_immutable_update
  BEFORE UPDATE OR DELETE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION payments_enforce_immutability();--> statement-breakpoint
CREATE TRIGGER payments_no_truncate
  BEFORE TRUNCATE ON "payments"
  FOR EACH STATEMENT EXECUTE FUNCTION payments_enforce_immutability();--> statement-breakpoint

-- Deferred constraint trigger verifying split sums for cash/reversal payments and locking splits after decision.
CREATE OR REPLACE FUNCTION payment_splits_verify_integrity() RETURNS trigger AS $$
DECLARE
  target_payment_id uuid;
  p_kind text;
  p_amount integer;
  p_status text;
  sum_bps integer;
  sum_cents integer;
BEGIN
  target_payment_id := COALESCE(NEW.payment_id, OLD.payment_id);
  SELECT kind::text, amount_cents, approval_status::text
    INTO p_kind, p_amount, p_status
    FROM payments WHERE id = target_payment_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND p_status <> 'pending' THEN
    RAISE EXCEPTION 'payment_splits are locked once payment is %', p_status;
  END IF;
  IF p_kind IN ('front_sale', 'upsell', 'refund', 'chargeback') THEN
    SELECT COALESCE(SUM(share_bps), 0), COALESCE(SUM(amount_cents), 0)
      INTO sum_bps, sum_cents
      FROM payment_splits WHERE payment_id = target_payment_id;
    IF sum_bps <> 10000 OR sum_cents <> p_amount THEN
      RAISE EXCEPTION 'payment_splits must sum to 10000 bps and % cents (got % bps, % cents)', p_amount, sum_bps, sum_cents;
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE CONSTRAINT TRIGGER payment_splits_sum_exact
  AFTER INSERT OR UPDATE OR DELETE ON "payment_splits"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION payment_splits_verify_integrity();--> statement-breakpoint

-- Canonical derived balance view (never stores mutable balance columns).
CREATE OR REPLACE VIEW deal_balances_v AS
SELECT
  d.id AS deal_id,
  d.gross_amount_cents,
  COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('front_sale', 'upsell')), 0)::integer AS approved_collected_cents,
  COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('refund', 'chargeback')), 0)::integer AS approved_reversed_cents,
  (
    COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('front_sale', 'upsell')), 0)
    - COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('refund', 'chargeback')), 0)
  )::integer AS approved_paid_cents,
  COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind = 'expense'), 0)::integer AS approved_expenses_cents,
  (
    COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'pending' AND p.kind IN ('front_sale', 'upsell')), 0)
    - COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'pending' AND p.kind IN ('refund', 'chargeback')), 0)
  )::integer AS pending_net_cents,
  (
    d.gross_amount_cents - (
      COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('front_sale', 'upsell')), 0)
      - COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('refund', 'chargeback')), 0)
    )
  )::integer AS remaining_cents,
  GREATEST(
    0,
    d.gross_amount_cents - (
      COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('front_sale', 'upsell')), 0)
      - COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('refund', 'chargeback')), 0)
    )
  )::integer AS owed_cents,
  GREATEST(
    0,
    (
      COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('front_sale', 'upsell')), 0)
      - COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('refund', 'chargeback')), 0)
    ) - d.gross_amount_cents
  )::integer AS overpaid_cents,
  CASE
    WHEN (
      d.gross_amount_cents - (
        COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('front_sale', 'upsell')), 0)
        - COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('refund', 'chargeback')), 0)
      )
    ) > 0 THEN 'owed'
    WHEN (
      d.gross_amount_cents - (
        COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('front_sale', 'upsell')), 0)
        - COALESCE(SUM(p.amount_cents) FILTER (WHERE p.approval_status = 'approved' AND p.kind IN ('refund', 'chargeback')), 0)
      )
    ) < 0 THEN 'overpaid'
    ELSE 'paid'
  END AS billing_status
FROM deals d
LEFT JOIN payments p ON p.deal_id = d.id
GROUP BY d.id, d.gross_amount_cents;--> statement-breakpoint

-- Seed default brand & payment modes idempotently.
INSERT INTO "brands" ("slug", "name", "color")
VALUES ('main-brand', 'Main Brand', '#2f4bc7')
ON CONFLICT DO NOTHING;--> statement-breakpoint

INSERT INTO "payment_modes" ("slug", "name", "processor_type", "default_fee_bps")
VALUES
  ('stripe', 'Stripe (Card)', 'card', 290),
  ('wire', 'Wire / ACH', 'bank_transfer', 0),
  ('zelle', 'Zelle', 'wallet', 0),
  ('paypal', 'PayPal', 'wallet', 349),
  ('check', 'Check', 'check', 0)
ON CONFLICT DO NOTHING;
