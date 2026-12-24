ALTER TABLE "erp_state" ADD COLUMN "new_after" integer;--> statement-breakpoint
ALTER TABLE "erp_state" ADD COLUMN "new_by_id" uuid REFERENCES "public"."staff_users"("id") ON DELETE restrict;
