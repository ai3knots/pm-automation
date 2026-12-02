CREATE TYPE "public"."book_category" AS ENUM('fiction', 'non_fiction', 'childrens');--> statement-breakpoint
CREATE TYPE "public"."book_format" AS ENUM('ebook', 'paperback', 'hardcover');--> statement-breakpoint
CREATE TYPE "public"."brief_status" AS ENUM('not_sent', 'sent', 'submitted', 'needs_information', 'accepted', 'not_needed');--> statement-breakpoint
CREATE TYPE "public"."brief_type" AS ENUM('editing_proofreading', 'formatting_publishing', 'cover_design', 'illustration');--> statement-breakpoint
CREATE TYPE "public"."handoff_status" AS ENUM('draft', 'confirmed');--> statement-breakpoint
CREATE TYPE "public"."manuscript_status" AS ENUM('not_yet_written', 'partial_draft', 'complete_unedited', 'previously_edited', 'final_approved');--> statement-breakpoint
CREATE TYPE "public"."plan_category" AS ENUM('publishing', 'ghostwriting', 'marketing');--> statement-breakpoint
CREATE TYPE "public"."plan_code" AS ENUM('publishing_global', 'publishing_nationwide', 'publishing_kickstarter', 'ghostwriting_amazon', 'marketing_gold_12m', 'marketing_silver_6m', 'marketing_starter');--> statement-breakpoint
CREATE TYPE "public"."publishing_platform" AS ENUM('amazon_kdp', 'barnes_noble', 'google_books', 'apple_books', 'kobo', 'ingramspark', 'draft2digital', 'walmart', 'chapters_indigo', 'books_express', 'global_distribution');--> statement-breakpoint
CREATE TYPE "public"."purchase_status" AS ENUM('active', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."trim_size" AS ENUM('5x8', '5.5x8.5', '6x9', '7x10', '8x8', '8x10', '8.25x11', '8.5x11', '8.5x11.5', 'other');--> statement-breakpoint
CREATE TABLE "book_details" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"subtitle" text,
	"author_name" text,
	"contributors" text,
	"category" "book_category",
	"description" text,
	"keywords" text[],
	"publishing_categories" text[],
	"formats" "book_format"[],
	"platforms" "publishing_platform"[],
	"trim_sizes" "trim_size"[],
	"trim_size_other" text,
	"isbn_ebook" text,
	"isbn_paperback" text,
	"isbn_hardcover" text,
	"imprint_name" text,
	"ebook_price_cents" integer,
	"paperback_price_cents" integer,
	"hardcover_price_cents" integer,
	"owns_publishing_rights" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"type" "brief_type" NOT NULL,
	"status" "brief_status" DEFAULT 'not_sent' NOT NULL,
	"sent_on" date,
	"submitted_on" date,
	"answers" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handoffs" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"manuscript_status" "manuscript_status",
	"manuscript_word_count" integer,
	"manuscript_notes" text,
	"client_expectations" text,
	"promises" text[],
	"future_requirements" text[],
	"welcome_call_at" timestamp with time zone,
	"status" "handoff_status" DEFAULT 'draft' NOT NULL,
	"confirmed_by_id" uuid,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"plan_code" "plan_code" NOT NULL,
	"name" text NOT NULL,
	"category" "plan_category" NOT NULL,
	"list_price_min_cents" integer NOT NULL,
	"list_price_max_cents" integer NOT NULL,
	"agreed_price_cents" integer,
	"revision_policy" "revision_policy",
	"revision_rounds" integer,
	"inclusions" text[] NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"included_with_id" uuid,
	"status" "purchase_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_plans_price_valid" CHECK ("project_plans"."agreed_price_cents" >= 0),
	CONSTRAINT "project_plans_revision_rounds_match_policy" CHECK (("project_plans"."revision_policy" is not distinct from 'limited') = ("project_plans"."revision_rounds" is not null))
);
--> statement-breakpoint
ALTER TABLE "book_details" ADD CONSTRAINT "book_details_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_confirmed_by_id_staff_users_id_fk" FOREIGN KEY ("confirmed_by_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_plans" ADD CONSTRAINT "project_plans_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_plans" ADD CONSTRAINT "project_plans_included_with_id_project_plans_id_fk" FOREIGN KEY ("included_with_id") REFERENCES "public"."project_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "briefs_project_type_unique" ON "briefs" USING btree ("project_id","type");--> statement-breakpoint
CREATE INDEX "project_plans_project_idx" ON "project_plans" USING btree ("project_id");