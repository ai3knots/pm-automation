import { listClientTasks } from "@/server/boards";
import { route } from "@/server/route";

// Client work across live projects. ?mine=true limits it to the signed-in person's.
export const GET = route(({ db, staff, query }) =>
  listClientTasks(db, staff, { mine: query.get("mine") === "true" }),
);
