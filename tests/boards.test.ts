// The boards. Moving client work: every move offered must be one the services
// accept and put the card where it was dragged, and every other move must be
// refused by the server too, not only left unoffered by the screen.
import { describe, expect, it } from "vitest";

import { eq } from "drizzle-orm";

import type { Db } from "../src/db/client";
import { tasks } from "../src/db/schema";
import type { BoardForm } from "../src/lib/board";
import { clientMove, clientViewer } from "../src/lib/client-task";
import { COVER_CHECKS, type StaffDto, type TaskDto } from "../src/lib/domain";
import { TASK_STAGES, type TaskStage } from "../src/lib/task-board";
import { listBoardProjects, listClientTasks } from "../src/server/boards";
import {
  createDeliverable,
  getDeliverable,
  setDeliverableArchived,
} from "../src/server/deliverables";
import { updateProject } from "../src/server/projects";
import { reviewDeliverable } from "../src/server/reviews";
import { listProjectTasks, updateTask } from "../src/server/tasks";
import { createVersion } from "../src/server/versions";
import { addProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const allPassed = Object.fromEntries(COVER_CHECKS.map((c) => [c.key, true]));

type Act = (action: string, extra?: object) => Promise<unknown>;

/** Work taken out of review without a decision, as records from before could be. */
const movedOutByHand = (db: Db, id: string) =>
  db.update(tasks).set({ stage: "in_progress" }).where(eq(tasks.id, id));

const send = async (act: Act) => {
  await act("submit");
  await act("approve", { checks: allPassed });
  await act("send");
};

/** Every situation a card can be in, and how to get there. */
const SITUATIONS: Record<string, (db: Db, pm: StaffDto, id: string, act: Act) => Promise<unknown>> = {
  "not started": async () => {},
  "in progress": (db, pm, id) => updateTask(db, pm, id, { stage: "in_progress" }),
  "asked the client": (db, pm, id) =>
    updateTask(db, pm, id, { stage: "waiting", clientNextStep: "Send us your photos" }),
  "awaiting review": (db, pm, id, act) => act("submit"),
  "approved, not sent": async (db, pm, id, act) => {
    await act("submit");
    await act("approve", { checks: allPassed });
  },
  returned: async (db, pm, id, act) => {
    await act("submit");
    await act("return", { comment: "Fix it" });
  },
  "submission lapsed": async (db, pm, id, act) => {
    await act("submit");
    await movedOutByHand(db, id);
  },
  "approval lapsed": async (db, pm, id, act) => {
    await act("submit");
    await act("approve", { checks: allPassed });
    await movedOutByHand(db, id);
  },
  "with client": (db, pm, id, act) => send(act),
  "client asked for changes": async (db, pm, id, act) => {
    await send(act);
    await act("client_changes", { channel: "email", comment: "Warmer" });
  },
  "asked for something towards the changes": async (db, pm, id, act) => {
    await send(act);
    await act("client_changes", { channel: "email", comment: "Warmer" });
    await updateTask(db, pm, id, { stage: "waiting", clientNextStep: "Send us the photo" });
  },
  "client approved": async (db, pm, id, act) => {
    await send(act);
    await act("client_approve", { channel: "email" });
  },
  "on hold from review": async (db, pm, id, act) => {
    await act("submit");
    await updateTask(db, pm, id, { stage: "on_hold" });
  },
  "cancelled after approval": async (db, pm, id, act) => {
    await send(act);
    await act("client_approve", { channel: "email" });
    await updateTask(db, pm, id, { stage: "cancelled" });
  },
};

async function setUp(db: Db, situation: string) {
  const made = await addProject(db);
  const project = await updateProject(db, made.pm, made.project.id, { pmId: made.pm.id });
  const item = await createDeliverable(db, made.pm, project.id, { type: "cover", waitingOn: "team" });
  const act: Act = async (action, extra = {}) => {
    const { version } = await getDeliverable(db, item.id);
    return reviewDeliverable(db, made.pm, item.id, { action, version, ...extra });
  };
  await SITUATIONS[situation](db, made.pm, item.id, act);
  const card = async (staff: StaffDto = made.pm) =>
    (await listProjectTasks(db, staff, project.id))[0];
  const move = async (to: TaskStage, staff: StaffDto = made.pm) => {
    const found = await card(staff);
    const client = found.client!;
    return clientMove(
      { stage: found.stage, ...client },
      clientViewer(staff, { ...found, client }),
      to,
    );
  };
  return { pm: made.pm, project, item, act, card, move };
}

const FORMS: Record<BoardForm, (db: Db, pm: StaffDto, card: TaskDto, act: Act) => Promise<unknown>> = {
  return: (db, pm, card, act) => act("return", { comment: "Fix it" }),
  send: (db, pm, card, act) => act("send"),
  client_approve: (db, pm, card, act) => act("client_approve", { channel: "call" }),
  client_changes: (db, pm, card, act) => act("client_changes", { channel: "call", comment: "More" }),
  new_version: (db, pm, card) => createVersion(db, pm, card.id, {}),
  withdraw_decision: (db, pm, card, act) => act("client_withdraw", { comment: "Wrong" }),
};

describe("what a drag does", () => {
  const cases = Object.keys(SITUATIONS).flatMap((situation) =>
    TASK_STAGES.map((to) => [situation, to] as [string, TaskStage]),
  );

  it.each(cases)("%s, dragged to %s", (situation, to) =>
    rolledBack(async (db) => {
      const { pm, item, act, card, move } = await setUp(db, situation);
      const found = await card();
      if (found.stage === to) return;
      const planned = await move(to);
      const drag = (extra: object = {}) => updateTask(db, pm, item.id, { stage: to, ...extra });

      if (planned.kind === "refused") {
        expect(planned.reason).not.toBe("");
        await expect(drag()).rejects.toMatchObject({ status: 409 });
        expect((await card()).stage).toBe(found.stage);
        return;
      }
      if (planned.kind === "form") {
        // The stage alone is never enough.
        await expect(drag()).rejects.toThrow();
        if (planned.form === "ask_client") await drag({ clientNextStep: "Send us the file" });
        else await FORMS[planned.form](db, pm, found, act);
      } else {
        await drag();
      }
      expect((await card()).stage).toBe(to);
    }),
  );

  it("offers a submission only where the service takes one", () =>
    rolledBack(async (db) => {
      for (const situation of ["returned", "approval lapsed"]) {
        const { act, move } = await setUp(db, situation);
        expect((await move("review")).kind).toBe("refused");
        await expect(act("submit")).rejects.toThrow();
      }
    }));

  it.each([
    ["awaiting review", "in_progress"],
    ["client approved", "waiting"],
  ] as const)("keeps %s to %s for the PM or an admin", (situation, to) =>
    rolledBack(async (db) => {
      const { item, move } = await setUp(db, situation);
      const other = await addStaff(db, "am");
      expect(await move(to, other)).toMatchObject({ kind: "refused" });
      await expect(updateTask(db, other, item.id, { stage: to })).rejects.toThrow(/PM or an admin/);
      expect((await move(to, await addStaff(db, "admin"))).kind).toBe("form");
    }),
  );
});

describe("what the boards show", () => {
  it("honours mine, and shows cancelled work as cancelled", () =>
    rolledBack(async (db) => {
      const { pm, project, item } = await setUp(db, "not started");
      const other = await addStaff(db, "am");
      const here = async (staff: StaffDto, mine: boolean) =>
        (await listClientTasks(db, staff, { mine })).tasks.filter((t) => t.projectId === project.id);
      expect(await here(pm, true)).toHaveLength(1);
      expect(await here(other, true)).toHaveLength(0);
      expect(await here(other, false)).toHaveLength(1);
      await setDeliverableArchived(db, pm, item.id, { archived: true });
      expect(await here(pm, false)).toMatchObject([{ stage: "cancelled" }]);
    }));

  it("leaves finished projects off the client work board, but not their own", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db, "not started");
      await updateProject(db, pm, project.id, { state: "completed" });
      const { tasks: all } = await listClientTasks(db, pm);
      expect(all.some((t) => t.projectId === project.id)).toBe(false);
      expect(await listProjectTasks(db, pm, project.id)).toHaveLength(1);
    }));

  it("shows each project with what is holding it up", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db, "not started");
      const [mine] = await listBoardProjects(db, pm, { mine: true });
      expect(mine).toMatchObject({ project: { id: project.id }, waiting: 1, overdue: 0 });
      expect(mine.bottleneck?.type).toBe("cover");
    }));
});
