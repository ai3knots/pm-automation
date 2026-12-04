import { route } from "@/server/route";
import { createTask, listProjectTasks } from "@/server/tasks";

export const GET = route(({ db, staff, params }) => listProjectTasks(db, staff, params.id));
// Department heads add cards too. The service decides who may, and on which project.
export const POST = route(
  async ({ db, staff, params, body }) => createTask(db, staff, params.id, await body()),
  { access: "anyone" },
);
