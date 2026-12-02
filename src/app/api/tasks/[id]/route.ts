import { route } from "@/server/route";
import { updateTask } from "@/server/tasks";

export const PATCH = route(async ({ db, staff, params, body }) =>
  updateTask(db, staff, params.id, await body()),
);
