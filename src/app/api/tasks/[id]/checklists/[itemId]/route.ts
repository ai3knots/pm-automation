import { deleteChecklistItem, updateChecklistItem } from "@/server/checklists";
import { route } from "@/server/route";

export const PATCH = route(
  async ({ db, staff, params, body }) =>
    updateChecklistItem(db, staff, params.id, params.itemId, await body()),
  { require: "tasks.work" },
);

export const DELETE = route(
  async ({ db, staff, params }) => deleteChecklistItem(db, staff, params.id, params.itemId),
  { require: "tasks.work" },
);
