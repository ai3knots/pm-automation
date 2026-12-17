import { type BoardScope, listBoardProjects, listClientTasks } from "@/server/boards";
import { AppError } from "@/server/errors";
import { route } from "@/server/route";

const VALID_SCOPES = new Set<BoardScope>(["client", "all", "internal"]);

export const GET = route(
  async ({ db, staff, query }) => {
    const rawScope = query.get("scope") ?? "client";
    if (!VALID_SCOPES.has(rawScope as BoardScope)) {
      throw new AppError(400, "Invalid board scope");
    }
    const scope = rawScope as BoardScope;
    const mine = query.get("mine") === "true";
    const needsAssignment = query.get("needs_assignment") === "true";
    const clientId = query.get("clientId") ?? undefined;
    const [projects, taskData] = await Promise.all([
      listBoardProjects(db, staff, { mine, clientId }),
      listClientTasks(db, staff, { mine, scope, needsAssignment }),
    ]);
    return { projects, tasks: taskData.tasks };
  },
  { require: "tasks.read" },
);
