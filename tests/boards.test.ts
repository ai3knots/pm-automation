// The boards: every move offered must be one the services accept, and put the
// card in the column it was dragged to.
import { describe, expect, it } from "vitest";

import { eq } from "drizzle-orm";

import type { Db } from "../src/db/client";
import { tasks } from "../src/db/schema";
import { type BoardDeliverableDto, type BoardForm, deliverableMove } from "../src/lib/board";
import { COVER_CHECKS, DELIVERABLE_STATUSES, type DeliverableStatus, type StaffDto } from "../src/lib/domain";
import { listBoardDeliverables, listBoardProjects } from "../src/server/boards";
import {
  createDeliverable,
  getDeliverable,
  setDeliverableArchived,
  updateDeliverable,
} from "../src/server/deliverables";
import { updateProject } from "../src/server/projects";
import { reviewDeliverable } from "../src/server/reviews";
import { createVersion } from "../src/server/versions";
import { addProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const allPassed = Object.fromEntries(COVER_CHECKS.map((c) => [c.key, true]));

type Act = (action: string, extra?: object) => Promise<unknown>;

/** Work taken out of review without a decision, as records from before could be. */
const movedOutByHand = (db: Db, id: string) =>
  db.update(tasks).set({ stage: "in_progress" }).where(eq(tasks.id, id));

/** Every situation a card can be in, and how to get there. */
const SITUATIONS: Record<string, (db: Db, pm: StaffDto, id: string, act: Act) => Promise<unknown>> = {
  "not started": async () => {},
  "in progress": (db, pm, id) => updateDeliverable(db, pm, id, { status: "in_progress" }),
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
  "with client": async (db, pm, id, act) => {
    await act("submit");
    await act("approve", { checks: allPassed });
    await act("send");
  },
  "client asked for changes": async (db, pm, id, act) => {
    await act("submit");
    await act("approve", { checks: allPassed });
    await act("send");
    await act("client_changes", { channel: "email", comment: "Warmer" });
  },
  "client approved": async (db, pm, id, act) => {
    await act("submit");
    await act("approve", { checks: allPassed });
    await act("send");
    await act("client_approve", { channel: "email" });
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
    (await listBoardDeliverables(db, staff, { projectId: project.id }))[0];
  return { pm: made.pm, project, item, act, card };
}

const FORMS: Record<BoardForm, (db: Db, pm: StaffDto, card: BoardDeliverableDto, act: Act) => Promise<unknown>> = {
  return: (db, pm, card, act) => act("return", { comment: "Fix it" }),
  send: (db, pm, card, act) => act("send"),
  client_approve: (db, pm, card, act) => act("client_approve", { channel: "call" }),
  client_changes: (db, pm, card, act) => act("client_changes", { channel: "call", comment: "More" }),
  new_version: (db, pm, card) => createVersion(db, pm, card.deliverable.id, {}),
  withdraw_decision: (db, pm, card, act) => act("client_withdraw", { comment: "Wrong" }),
};

describe("what a drag does", () => {
  const cases = Object.keys(SITUATIONS).flatMap((situation) =>
    DELIVERABLE_STATUSES.map((to) => [situation, to] as [string, DeliverableStatus]),
  );

  it.each(cases)("%s, dragged to %s", (situation, to) =>
    rolledBack(async (db) => {
      const { pm, item, act, card } = await setUp(db, situation);
      const found = await card();
      const move = deliverableMove(found, to);
      if (move.kind === "refused") {
        expect(move.reason).not.toBe("");
        return;
      }
      if (move.kind === "save") await updateDeliverable(db, pm, item.id, { status: move.status });
      if (move.kind === "submit") await act("submit");
      if (move.kind === "form") await FORMS[move.form](db, pm, found, act);
      expect((await getDeliverable(db, item.id)).status).toBe(to);
    }),
  );

  it("offers a submission only where the service takes one", () =>
    rolledBack(async (db) => {
      for (const situation of ["returned", "approval lapsed"]) {
        const { act, card } = await setUp(db, situation);
        expect(deliverableMove(await card(), "internal_review").kind).toBe("refused");
        await expect(act("submit")).rejects.toThrow();
      }
    }));

  it.each([
    ["awaiting review", "in_progress"],
    ["client approved", "with_client"],
  ] as const)("keeps %s to %s for the PM or an admin", (situation, to) =>
    rolledBack(async (db) => {
      const { card } = await setUp(db, situation);
      const other = await addStaff(db, "am");
      expect(deliverableMove(await card(other), to)).toMatchObject({ kind: "refused" });
      expect(deliverableMove(await card(await addStaff(db, "admin")), to).kind).toBe("form");
    }),
  );
});

describe("what the boards show", () => {
  it("leaves out archived work, and honours mine", () =>
    rolledBack(async (db) => {
      const { pm, project, item } = await setUp(db, "not started");
      const other = await addStaff(db, "am");
      const here = async (staff: StaffDto, mine: boolean) =>
        (await listBoardDeliverables(db, staff, { mine })).filter(
          (c) => c.deliverable.projectId === project.id,
        );
      expect(await here(pm, true)).toHaveLength(1);
      expect(await here(other, true)).toHaveLength(0);
      expect(await here(other, false)).toHaveLength(1);
      await setDeliverableArchived(db, pm, item.id, { archived: true });
      expect(await here(pm, false)).toHaveLength(0);
    }));

  it("leaves finished projects off the deliverables board, but not their own", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db, "not started");
      await updateProject(db, pm, project.id, { state: "completed" });
      const all = await listBoardDeliverables(db, pm);
      expect(all.some((c) => c.deliverable.projectId === project.id)).toBe(false);
      expect(await listBoardDeliverables(db, pm, { projectId: project.id })).toHaveLength(1);
    }));

  it("shows each project with what is holding it up", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db, "not started");
      const [mine] = await listBoardProjects(db, pm, { mine: true });
      expect(mine).toMatchObject({ project: { id: project.id }, waiting: 1, overdue: 0 });
      expect(mine.bottleneck?.type).toBe("cover");
    }));
});
