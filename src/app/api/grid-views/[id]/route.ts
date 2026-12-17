import { deleteGridView, updateGridView } from "@/server/grid-views";
import { route } from "@/server/route";

export const PATCH = route(
  async ({ db, staff, params, body }) => updateGridView(db, staff, params.id, await body()),
  { require: "authenticated" },
);

export const DELETE = route(
  ({ db, staff, params }) => deleteGridView(db, staff, params.id),
  { require: "authenticated" },
);
