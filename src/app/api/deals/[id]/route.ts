import { amendDeal, getDeal } from "@/server/deals";
import { route } from "@/server/route";

export const GET = route(
  ({ db, staff, params }) => getDeal(db, staff, params.id),
  { require: "projects.financials.read" },
);

export const PATCH = route(
  async ({ db, staff, params, body }) => amendDeal(db, staff, params.id, await body()),
  { require: "projects.financials.read" },
);
