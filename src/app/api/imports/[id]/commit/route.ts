import { commitImportBatch } from "@/server/imports";
import { route } from "@/server/route";

export const POST = route(
  ({ db, staff, params }) => commitImportBatch(db, staff, params.id),
  { require: "leads.write" },
);
