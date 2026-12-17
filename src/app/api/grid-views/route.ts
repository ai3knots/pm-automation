import { createGridView, listGridViews } from "@/server/grid-views";
import { route } from "@/server/route";
import type { GRID_NAMES } from "@/server/validation-commercial";

export const GET = route(
  ({ db, staff, query }) =>
    listGridViews(db, staff, (query.get("grid") as (typeof GRID_NAMES)[number] | null) ?? undefined),
  { require: "authenticated" },
);

export const POST = route(
  async ({ db, staff, body }) => createGridView(db, staff, await body()),
  { require: "authenticated" },
);
