import { route } from "@/server/route";
import { bulkUpdateTasks } from "@/server/tasks";

export const POST = route(
  async ({ db, staff, body }) => ({ tasks: await bulkUpdateTasks(db, staff, await body()) }),
  { require: "tasks.work" },
);
