import { route } from "@/server/route";
import { deleteSalesTarget, updateSalesTarget } from "@/server/targets";

export const PATCH = route(
  async ({ db, staff, params, body }) => updateSalesTarget(db, staff, params.id, await body()),
  { require: "projects.financials.read" },
);

export const DELETE = route(
  ({ db, staff, params }) => deleteSalesTarget(db, staff, params.id),
  { require: "projects.financials.read" },
);
