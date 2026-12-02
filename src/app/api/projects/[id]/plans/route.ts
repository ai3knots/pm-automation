import { addPlan, listPlans } from "@/server/plans";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => listPlans(db, params.id));
export const POST = route(async ({ db, staff, params, body }) =>
  addPlan(db, staff, params.id, await body()),
);
