CREATE TYPE "public"."comment_author_type" AS ENUM('staff', 'ai');--> statement-breakpoint
ALTER TABLE "comments" ALTER COLUMN "author_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "author_type" "comment_author_type" DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "sources" jsonb;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_matches_type" CHECK (("comments"."author_type" = 'staff') = ("comments"."author_id" is not null));