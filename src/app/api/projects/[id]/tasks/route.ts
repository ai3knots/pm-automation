import { route } from "@/server/route";
import { createTask, listProjectTasks } from "@/server/tasks";

export const GET = route(({ db, staff, params }) => listProjectTasks(db, staff, params.id));
export const POST = route(async ({ db, staff, params, body }) =>
  createTask(db, staff, params.id, await body()),
);
