import { getBrand, updateBrand } from "@/server/brands";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getBrand(db, params.id), { require: "authenticated" });

export const PATCH = route(
  async ({ db, staff, params, body }) => updateBrand(db, staff, params.id, await body()),
  { require: "projects.financials.read" },
);
