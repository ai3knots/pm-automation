import { getDeliverable, updateDeliverable } from "@/server/deliverables";
import { route } from "@/server/route";

// The staff view, including internal fields.
export const GET = route(({ db, params }) => getDeliverable(db, params.id));
export const PATCH = route(async ({ db, staff, params, body }) =>
  updateDeliverable(db, staff, params.id, await body()),
);
