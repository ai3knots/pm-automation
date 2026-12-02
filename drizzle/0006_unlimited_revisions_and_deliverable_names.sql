CREATE TYPE "public"."revision_policy" AS ENUM('unlimited', 'limited');--> statement-breakpoint
ALTER TYPE "public"."deliverable_type" ADD VALUE 'proofreading' BEFORE 'cover';--> statement-breakpoint
ALTER TYPE "public"."deliverable_type" ADD VALUE 'illustrations' BEFORE 'manuscript';--> statement-breakpoint
ALTER TYPE "public"."deliverable_type" ADD VALUE 'formatting' BEFORE 'manuscript';--> statement-breakpoint
ALTER TABLE "deliverables" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "revision_policy" "revision_policy";--> statement-breakpoint
-- Existing projects with a number of rounds are "limited".
UPDATE "projects" SET "revision_policy" = 'limited' WHERE "revision_rounds" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_revision_rounds_match_policy" CHECK (("projects"."revision_policy" is not distinct from 'limited') = ("projects"."revision_rounds" is not null));