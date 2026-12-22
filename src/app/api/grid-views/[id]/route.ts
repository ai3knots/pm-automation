import { deleteGridView } from "@/server/grid-views";
import { route } from "@/server/route";

export const DELETE = route(
  ({ db, staff, params }) => deleteGridView(db, staff, params.id),
  { require: "authenticated" },
);
