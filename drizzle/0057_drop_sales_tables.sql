-- The lead pipeline, sales, payments, imports, exports and the IP allowlist belong to the
-- company's ERP, so their tables go. Client records, their notes and their history stay.
DROP VIEW IF EXISTS "deal_balances_v";--> statement-breakpoint
ALTER TABLE "project_plans" DROP COLUMN "deal_id";--> statement-breakpoint
ALTER TABLE "handoffs" DROP COLUMN "deal_id";--> statement-breakpoint
DROP TABLE "payment_splits";--> statement-breakpoint
DROP TABLE "payment_documents";--> statement-breakpoint
DROP TABLE "payments";--> statement-breakpoint
DROP TABLE "payment_modes";--> statement-breakpoint
DROP TABLE "deal_events";--> statement-breakpoint
DROP TABLE "deal_items";--> statement-breakpoint
DROP TABLE "deals";--> statement-breakpoint
DROP TABLE "sales_targets";--> statement-breakpoint
DROP TABLE "import_batch_rows";--> statement-breakpoint
DROP TABLE "import_batches";--> statement-breakpoint
DROP TABLE "export_logs";--> statement-breakpoint
DROP TABLE "ip_allowlist_entries";--> statement-breakpoint
DROP TABLE "security_settings";--> statement-breakpoint
DROP FUNCTION IF EXISTS payments_enforce_immutability();--> statement-breakpoint
DROP FUNCTION IF EXISTS payment_splits_verify_integrity();--> statement-breakpoint
DROP TYPE "public"."deal_handoff_status";--> statement-breakpoint
DROP TYPE "public"."deal_kind";--> statement-breakpoint
DROP TYPE "public"."deal_status";--> statement-breakpoint
DROP TYPE "public"."payment_approval_status";--> statement-breakpoint
DROP TYPE "public"."payment_doc_type";--> statement-breakpoint
DROP TYPE "public"."payment_kind";--> statement-breakpoint
DROP TYPE "public"."payment_processor_type";--> statement-breakpoint
DROP TYPE "public"."sales_team";--> statement-breakpoint
DROP TYPE "public"."split_role";--> statement-breakpoint
DROP TYPE "public"."target_metric";--> statement-breakpoint
DROP TYPE "public"."target_scope";
