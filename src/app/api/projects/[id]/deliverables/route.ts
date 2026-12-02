import { createDeliverable, listDeliverables } from "@/server/deliverables";
import { route } from "@/server/route";

// The staff view: includes internal fields and archived deliverables.
export const GET = route(({ db, params }) =>
  listDeliverables(db, params.id, { includeArchived: true }),
);
export const POST = route(async ({ db, staff, params, body }) =>
  createDeliverable(db, staff, params.id, await body()),
);
