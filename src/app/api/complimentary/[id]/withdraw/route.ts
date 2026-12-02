import { withdrawComplimentary } from "@/server/revision-work";
import { route } from "@/server/route";

// Adds a withdrawal; the approval itself is never edited.
export const POST = route(async ({ db, staff, params, body }) =>
  withdrawComplimentary(db, staff, params.id, await body()),
);
