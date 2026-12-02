import { updateDeliverable } from "@/server/deliverables";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  updateDeliverable(db, staff, params.id, await body()),
);
