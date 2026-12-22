import { addChecklistItem } from "@/server/checklists";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, staff, params, body }) => addChecklistItem(db, staff, params.id, await body()),
  { require: "tasks.work" },
);
