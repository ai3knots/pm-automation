import { createBrand, listBrands } from "@/server/brands";
import { route } from "@/server/route";

export const GET = route(
  ({ db, query }) => listBrands(db, { includeInactive: query.get("includeInactive") === "true" }),
  { require: "authenticated" },
);

export const POST = route(
  async ({ db, staff, body }) => createBrand(db, staff, await body()),
  { require: "projects.financials.read" },
);
