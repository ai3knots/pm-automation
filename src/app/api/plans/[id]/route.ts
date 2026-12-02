import { updatePlan } from "@/server/plans";
import { route } from "@/server/route";

// No delete: a purchase entered by mistake is cancelled.
export const PATCH = route(async ({ db, staff, params, body }) =>
  updatePlan(db, staff, params.id, await body()),
);
