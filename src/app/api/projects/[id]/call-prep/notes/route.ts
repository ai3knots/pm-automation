import { addDiscoveryNote } from "@/server/call-prep";
import { route } from "@/server/route";

export const POST = route(async ({ db, staff, params, body }) =>
  addDiscoveryNote(db, staff, params.id, await body()),
);
