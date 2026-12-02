import { setDeliverableArchived } from "@/server/deliverables";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  setDeliverableArchived(db, staff, params.id, await body()),
);
