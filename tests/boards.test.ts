// The boards. Moving client work: account management can move freely across
// stages, while non-account workers stay inside team stages.
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { CLIENT_MANAGED_STAGES, clientMoveRefusal } from "../src/lib/client-task";
import type { StaffDto } from "../src/lib/domain";
import { TASK_STAGES, type TaskStage } from "../src/lib/task-board";
import { listBoardProjects, listClientTasks } from "../src/server/boards";
import { updateProject } from "../src/server/projects";
import { listProjectTasks, updateTask } from "../src/server/tasks";
import { addProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

async function setUp(db: Db) {
  const made = await addProject(db);
  const project = await updateProject(db, made.pm, made.project.id, { pmId: made.pm.id });
  const item = await addClientWork(db, made.pm, project.id, { type: "cover" });
  const card = async (staff: StaffDto = made.pm) =>
    (await listProjectTasks(db, staff, project.id)).find((t) => t.id === item.id)!;
  return { pm: made.pm, project, item, card };
}

describe("what a drag does", () => {
  it("matches clientMoveRefusal for every stage move by a non-account owner", () =>
    rolledBack(async (db) => {
      const { pm, item, card } = await setUp(db);
      const worker = await addStaff(db, "employee");
      await updateTask(db, pm, item.id, { ownerId: worker.id });

      for (const to of TASK_STAGES) {
        if (to === "todo") continue;
        await updateTask(db, worker, item.id, { stage: "todo" });
        const found = await card(worker);
        const refusal = clientMoveRefusal(worker, found, to);
        if (refusal) {
          await expect(updateTask(db, worker, item.id, { stage: to })).rejects.toMatchObject({
            status: 403,
          });
          expect((await card()).stage).toBe("todo");
        } else {
          await updateTask(db, worker, item.id, { stage: to });
          expect((await card()).stage).toBe(to);
        }
      }
    }));

  it("lets account management drag between any two stages", () =>
    rolledBack(async (db) => {
      const { pm, item, card } = await setUp(db);
      const am = await addStaff(db, "admin");
      const order: TaskStage[] = [
        "onboarded",
        "in_progress",
        "review",
        "revisions",
        "ready",
        "waiting",
        "in_progress",
        "on_hold",
        "cancelled",
        "completed",
        "published",
        "todo",
      ];
      for (const stage of order) {
        const before = await card();
        expect(clientMoveRefusal(am, before, stage)).toBeNull();
        await updateTask(db, am, item.id, { stage });
        expect((await card()).stage).toBe(stage);
      }
      expect(CLIENT_MANAGED_STAGES).toEqual(["waiting", "ready", "completed", "on_hold", "cancelled", "published"]);
      expect((await card(pm)).stage).toBe("todo");
    }));
});

describe("what the boards show", () => {
  it("honours mine, and shows cancelled work as cancelled", () =>
    rolledBack(async (db) => {
      const { pm, project, item } = await setUp(db);
      const other = await addStaff(db, "admin");
      const here = async (staff: StaffDto, mine: boolean) =>
        (await listClientTasks(db, staff, { mine })).tasks.filter((t) => t.projectId === project.id);
      expect(await here(pm, true)).toHaveLength(1);
      expect(await here(other, true)).toHaveLength(0);
      expect(await here(other, false)).toHaveLength(1);
      await updateTask(db, pm, item.id, { stage: "cancelled" });
      expect(await here(pm, false)).toMatchObject([{ stage: "cancelled" }]);
    }));

  it("leaves finished projects off the client work board, but not their own", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await updateProject(db, pm, project.id, { state: "completed" });
      const { tasks: all } = await listClientTasks(db, pm);
      expect(all.some((t) => t.projectId === project.id)).toBe(false);
      expect(await listProjectTasks(db, pm, project.id)).toHaveLength(1);
    }));

  it("shows each project with what is holding it up", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const [mine] = await listBoardProjects(db, pm, { mine: true });
      expect(mine).toMatchObject({ project: { id: project.id }, waiting: 1, overdue: 0 });
      expect(mine.bottleneck?.type).toBe("cover");
    }));
});
