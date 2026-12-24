-- Projects brought over from the company ERP, and who wrote what there.
ALTER TYPE "public"."comment_author_type" ADD VALUE IF NOT EXISTS 'erp';--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "external_author" text;--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "uploaded_by_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "external_uploader" text;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploader_known" CHECK ("attachments"."uploaded_by_id" is not null or "attachments"."external_uploader" is not null);--> statement-breakpoint
CREATE TABLE "erp_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"local_id" uuid NOT NULL,
	"erp_id" integer NOT NULL,
	"project_id" uuid NOT NULL,
	"version" text,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "erp_links" ADD CONSTRAINT "erp_links_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "erp_links_erp_unique" ON "erp_links" USING btree ("kind","erp_id");--> statement-breakpoint
CREATE UNIQUE INDEX "erp_links_local_unique" ON "erp_links" USING btree ("kind","local_id");--> statement-breakpoint
CREATE INDEX "erp_links_project_idx" ON "erp_links" USING btree ("project_id");
