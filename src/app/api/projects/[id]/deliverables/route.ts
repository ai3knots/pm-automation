import { createDeliverable, listDeliverables } from "@/server/deliverables";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => listDeliverables(db, params.id));
export const POST = route(async ({ db, staff, params, body }) =>
  createDeliverable(db, staff, params.id, await body()),
);
