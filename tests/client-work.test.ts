// Client work is a client-facing task: one card, with stricter rules. What staff
// without account duties get of it, and what June says about it, stay narrow.
import { describe, expect, it } from "vitest";

import { buildAgentContext } from "../src/server/agent/context";
import { getCardPage, getTaskBoard } from "../src/server/card-views";
import { addComment } from "../src/server/comments";
import { createDeliverable, getDeliverable } from "../src/server/deliverables";
import { getMyWork } from "../src/server/my-work";
import { updateProject } from "../src/server/projects";
import { reviewDeliverable } from "../src/server/reviews";
import { createTask, updateTask } from "../src/server/tasks";
import { listVersions } from "../src/server/versions";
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
  it("is added from the task form, with its first version", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const made = await createTask(db, pm, project.id, {
        title: "Cover",
        clientType: "cover",
        clientNextStep: "We are drawing it",
        priority: "medium",
        estimatedHours: 1,
      });
      expect(made.client).toMatchObject({
        type: "cover",
        version: 1,
        review: null,
        told: { nextStep: "We are drawing it" },
      });
      expect(await listVersions(db, made.id)).toMatchObject([{ number: 1, current: true }]);
      expect(await getDeliverable(db, made.id)).toMatchObject({
        name: null,
        status: "not_started",
        waitingOn: "team",
      });
    }));

  it("refuses what only client work has on an internal card, and the other way round", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const card = { title: "Sketches", estimatedHours: 1, priority: "medium" };
      const internal = await createTask(db, pm, project.id, card);
      for (const input of [{ clientType: "cover" }, { clientNextStep: "Soon" }]) {
        await expect(updateTask(db, pm, internal.id, input)).rejects.toMatchObject({ status: 400 });
      }
      await expect(
        createTask(db, pm, project.id, { ...card, title: "Other", clientType: "other" }),
      ).rejects.toThrow(/name the client would recognise/);
    }));

  it("lets internal cards move freely while client work cannot skip its gates", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const card = { estimatedHours: 1, priority: "medium" };
      const internal = await createTask(db, pm, project.id, { ...card, title: "Sketches" });
      const cover = await createTask(db, pm, project.id, {
        ...card,
        title: "Cover",
        clientType: "cover",
      });
      for (const stage of ["completed", "waiting", "review", "todo"]) {
        expect((await updateTask(db, pm, internal.id, { stage })).stage).toBe(stage);
      }
      await expect(updateTask(db, pm, cover.id, { stage: "completed" })).rejects.toMatchObject({
        status: 409,
      });
      await expect(updateTask(db, pm, cover.id, { stage: "waiting" })).rejects.toThrow(
        /needed from the client/,
      );
      await updateTask(db, pm, cover.id, { stage: "review" });
      await expect(updateTask(db, pm, cover.id, { stage: "waiting" })).rejects.toThrow(
        /internal approval/,
      );
      await expect(
        reviewDeliverable(db, pm, cover.id, { action: "send", version: 1 }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await getDeliverable(db, cover.id)).status).toBe("internal_review");
    }));

  it("is worked by its owner and members, who get nothing the client is told", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const owner = await addStaff(db, "employee");
      const bystander = await addStaff(db, "employee");
      const card = { estimatedHours: 1, priority: "medium" };
      // On the project through a card of their own, but not on the client work.
      await createTask(db, pm, project.id, { ...card, title: "Index", ownerId: bystander.id });
      const cover = await createTask(db, pm, project.id, {
        ...card,
        title: "Cover",
        clientType: "cover",
        clientNextStep: "PLANTED step",
        description: "Use the blue",
        ownerId: owner.id,
        dueDate: "2031-01-01",
      });

      const board = await getTaskBoard(db, bystander, project.id);
      expect(board.tasks.map((t) => t.title)).toEqual(["Index"]);
      expect(board.project.clientWork).toMatchObject([{ title: "Cover v1", dueDate: "2031-01-01" }]);
      expect(JSON.stringify(board)).not.toMatch(/PLANTED|Use the blue/);
      await expect(getCardPage(db, bystander, cover.id)).rejects.toMatchObject({ status: 404 });
      await expect(
        updateTask(db, bystander, cover.id, { stage: "in_progress" }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        addComment(db, bystander, cover.id, { body: {} }),
      ).rejects.toThrow();

      const page = await getCardPage(db, owner, cover.id);
      expect(page.task).toMatchObject({
        description: "Use the blue",
        client: { type: "cover", told: null, overAllowance: null },
      });
      expect(JSON.stringify(page)).not.toMatch(/PLANTED/);
      expect(JSON.stringify(await getMyWork(db, owner))).not.toMatch(/PLANTED/);

      await updateTask(db, owner, cover.id, { stage: "in_progress" });
      expect((await updateTask(db, owner, cover.id, { stage: "review" })).client).toMatchObject({
        review: "awaiting_review",
        told: null,
      });
      for (const input of [{ title: "Jacket" }, { dueDate: "2031-02-01" }, { clientNextStep: "x" }]) {
        await expect(updateTask(db, owner, cover.id, input)).rejects.toMatchObject({ status: 403 });
      }
      for (const stage of ["waiting", "completed", "cancelled", "in_progress"]) {
        await expect(updateTask(db, owner, cover.id, { stage })).rejects.toMatchObject({
          status: 409,
        });
      }
    }));

  it("keeps client details and decisions off the card’s activity", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const owner = await addStaff(db, "employee");
      const cover = await createTask(db, pm, project.id, {
        title: "Cover",
        clientType: "cover",
        estimatedHours: 1,
        priority: "medium",
        ownerId: owner.id,
      });
      await updateTask(db, pm, cover.id, { clientNextStep: "PLANTED step" });
      await sendToClient(db, cover.id);
      await approveByClient(db, cover.id);
      const page = await getCardPage(db, owner, cover.id);
      expect(JSON.stringify(page)).not.toMatch(/PLANTED|Sent to the client|by email/);
    }));

  it("stops asking for something once it is here", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const cover = await createDeliverable(db, pm, project.id, {
        type: "cover",
        waitingOn: "team",
        dueDate: "2031-01-01",
      });
      await updateTask(db, pm, cover.id, { stage: "waiting", clientNextStep: "Send your photo" });
      expect(await getDeliverable(db, cover.id)).toMatchObject({
        status: "in_progress",
        waitingOn: "client",
        clientNextStep: "Send your photo",
        dueDate: "2031-01-01",
      });
      await updateTask(db, pm, cover.id, { stage: "in_progress" });
      expect(await getDeliverable(db, cover.id)).toMatchObject({
        waitingOn: "team",
        clientNextStep: null,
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
        relatedTaskId: cover.id,
      });
      expect(part.relatedTaskId).toBe(cover.id);
      await expect(
        createTask(db, pm, project.id, { ...card, title: "Inks", relatedTaskId: part.id }),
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
