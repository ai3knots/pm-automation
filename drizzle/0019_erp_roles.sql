CREATE TYPE "public"."department" AS ENUM('writing', 'editing', 'cover_design', 'websites', 'publishing', 'marketing', 'animation');--> statement-breakpoint
ALTER TABLE "staff_users" ALTER COLUMN "role" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."staff_role";--> statement-breakpoint
CREATE TYPE "public"."staff_role" AS ENUM('animation_head', 'ceo', 'design_head', 'development_head', 'employee', 'front_sale_head', 'front_seller', 'hr_manager', 'it', 'marketing_head', 'production_member', 'project_manager_sales', 'publishing_smm_head', 'upsale_head', 'upseller', 'vp', 'writing_head');--> statement-breakpoint
-- Hand-written: carries the three earlier roles over. An admin becomes CEO, who may
-- still be a project's PM or AM; AMs become Upsellers.
ALTER TABLE "staff_users" ALTER COLUMN "role" SET DATA TYPE "public"."staff_role" USING (
  CASE "role"
    WHEN 'admin' THEN 'ceo'
    WHEN 'pm' THEN 'project_manager_sales'
    WHEN 'am' THEN 'upseller'
    ELSE "role"
  END
)::"public"."staff_role";--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "department" "department";--> statement-breakpoint
ALTER TABLE "staff_users" ADD COLUMN "reports_to_id" uuid;--> statement-breakpoint
ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_reports_to_id_staff_users_id_fk" FOREIGN KEY ("reports_to_id") REFERENCES "public"."staff_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_department_matches_role" CHECK (("staff_users"."department" is not null) = ("staff_users"."role" in ('employee', 'production_member')));--> statement-breakpoint
ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_not_own_head" CHECK ("staff_users"."reports_to_id" <> "staff_users"."id");