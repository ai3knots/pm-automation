ALTER TABLE "attachments" ADD COLUMN "client_file_id" uuid;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_client_file_id_client_files_id_fk" FOREIGN KEY ("client_file_id") REFERENCES "public"."client_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attachments_client_file_unique" ON "attachments" USING btree ("task_id","client_file_id");
