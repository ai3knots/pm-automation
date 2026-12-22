import { updateBrand } from "@/server/brands";
import { route } from "@/server/route";

export const PATCH = route(
  async ({ db, staff, params, body }) => updateBrand(db, staff, params.id, await body()),
  { require: "projects.financials.read" },
);
