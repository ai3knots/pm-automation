import { addChecklistItem, listChecklists } from "@/server/checklists";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, params }) => ({ items: await listChecklists(db, staff, params.id) }),
  { require: "tasks.read" },
);

export const POST = route(
  async ({ db, staff, params, body }) => addChecklistItem(db, staff, params.id, await body()),
  { require: "tasks.work" },
);
