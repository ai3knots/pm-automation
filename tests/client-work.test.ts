// Client work is stored as client-facing tasks. The task screens do not reach it
// yet, and what June says about it stays within what the stage allows.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { tasks } from "../src/db/schema";
import { buildAgentContext } from "../src/server/agent/context";
import { getCardPage, getTaskBoard } from "../src/server/card-views";
import { createDeliverable, getDeliverable } from "../src/server/deliverables";
import { updateProject } from "../src/server/projects";
import { createTask, listOpenTasksFor, updateTask } from "../src/server/tasks";
import {
  addManagedProject,
  addProject,
  addStaff,
  approveByClient,
  sendToClient,
  setupTestDb,
} from "./helpers";

const rolledBack = setupTestDb();

describe("a client-facing task", () => {
  it("is stored as a task, and the task screens leave it alone for now", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const cover = await createDeliverable(db, pm, project.id, {
        type: "cover",
        waitingOn: "team",
        internalNextStep: "Chase the illustrator",
      });
      const [stored] = await db.select().from(tasks).where(eq(tasks.id, cover.id));
      expect(stored).toMatchObject({
        title: "Cover",
        description: "Chase the illustrator",
        clientType: "cover",
        stage: "todo",
        version: 1,
      });

      expect((await getTaskBoard(db, pm, project.id)).tasks).toEqual([]);
      expect(await listOpenTasksFor(db, stored.assigneeId)).toEqual([]);
      await expect(getCardPage(db, pm, cover.id)).rejects.toMatchObject({ status: 404 });
      await expect(updateTask(db, pm, cover.id, { stage: "completed" })).rejects.toMatchObject({
        status: 404,
      });
    }));

  it("can have internal cards as parts of it, and no card as part of an internal one", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const cover = await createDeliverable(db, pm, project.id, {
        type: "cover",
        waitingOn: "team",
      });
      const card = { estimatedHours: 1, priority: "medium" };
      const part = await createTask(db, pm, project.id, {
        ...card,
        title: "Sketches",
        deliverableId: cover.id,
      });
      expect(part.deliverableId).toBe(cover.id);
      await expect(
        createTask(db, pm, project.id, { ...card, title: "Inks", deliverableId: part.id }),
      ).rejects.toMatchObject({ status: 400 });
    }));

  it("passes to the new PM while it is open", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const add = () =>
        createDeliverable(db, pm, project.id, { type: "formatting", waitingOn: "team" });
      const open = await add();
      const done = await add();
      await sendToClient(db, done.id);
      await approveByClient(db, done.id);
      const next = await addStaff(db, "pm");
      await updateProject(db, pm, project.id, { pmId: next.id });
      expect((await getDeliverable(db, open.id)).ownerId).toBe(next.id);
      expect((await getDeliverable(db, done.id)).ownerId).toBe(pm.id);
    }));

  it("gives June no date while it is on hold", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await createDeliverable(db, pm, project.id, {
        type: "cover",
        status: "on_hold",
        waitingOn: "nobody",
        dueDate: "2026-01-05",
      });
      const { context } = await buildAgentContext(db, project.id);
      expect(context.deliverables).toEqual([
        expect.objectContaining({
          status: "On hold",
          nextMove: "nobody",
          dueDate: null,
          overdue: false,
        }),
      ]);
      expect(context.etas.coverConcept).toBeNull();
    }));
});
