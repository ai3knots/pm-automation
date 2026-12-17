// Client work is a client-facing task: readable by project members like any card,
// while client-facing stages, edits, clientNextStep, and sent-to-client markers stay
// restricted to account management.
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import { textComment } from "../src/lib/comment-doc";
import { buildAgentContext } from "../src/server/agent/context";
import { addAttachment, listAttachments, markAttachmentSent } from "../src/server/attachments";
import { getCardPage, getTaskBoard } from "../src/server/card-views";
import { addComment } from "../src/server/comments";
import { getClientWork } from "../src/server/client-tasks";
import { getMyWork } from "../src/server/my-work";
import { updateProject } from "../src/server/projects";
import { createTask, updateTask } from "../src/server/tasks";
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
  it("is added from the task form with client fields", () =>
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
        told: { nextStep: "We are drawing it" },
      });
      expect(await getClientWork(db, made.id)).toMatchObject({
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

  it("lets account management move freely and tracks waitingSince for review and client waiting", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const cover = await createTask(db, pm, project.id, {
        title: "Cover",
        clientType: "cover",
        estimatedHours: 1,
        priority: "medium",
      });

      await updateTask(db, pm, cover.id, { stage: "review" });
      expect(await getClientWork(db, cover.id)).toMatchObject({
        status: "internal_review",
        waitingSince: expect.any(String),
      });

      await updateTask(db, pm, cover.id, { stage: "waiting", clientNextStep: "Check this concept" });
      expect(await getClientWork(db, cover.id)).toMatchObject({
        status: "with_client",
        waitingOn: "client",
        waitingSince: expect.any(String),
        clientNextStep: "Check this concept",
      });

      await updateTask(db, pm, cover.id, { stage: "in_progress" });
      expect(await getClientWork(db, cover.id)).toMatchObject({
        status: "in_progress",
        waitingOn: "team",
        waitingSince: expect.any(String),
        clientNextStep: null,
      });

      await updateTask(db, pm, cover.id, { stage: "completed" });
      expect(await getClientWork(db, cover.id)).toMatchObject({
        status: "approved",
        waitingOn: "nobody",
        waitingSince: null,
      });
    }));

  it("lets project members read and work team stages while hiding clientNextStep and client stages", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const owner = await addStaff(db, "employee");
      const member = await addStaff(db, "employee");
      const outsider = await addStaff(db, "employee");
      const card = { estimatedHours: 1, priority: "medium" };
      // On the project through a card of their own, not assigned to the client work.
      await createTask(db, pm, project.id, { ...card, title: "Index", ownerId: member.id });
      const cover = await createTask(db, pm, project.id, {
        ...card,
        title: "Cover",
        clientType: "cover",
        clientNextStep: "PLANTED step",
        description: "Use the blue",
        ownerId: owner.id,
        memberIds: [member.id],
        dueDate: "2031-01-01",
      });

      // Project member sees the card on the board and can view/comment, without clientNextStep.
      const board = await getTaskBoard(db, member, project.id);
      expect(board.tasks.map((t) => t.title).sort()).toEqual(["Cover", "Index"]);
      expect(board.project.clientWork).toMatchObject([{ title: "Cover", dueDate: "2031-01-01" }]);
      expect(JSON.stringify(board)).not.toMatch(/PLANTED/);
      const memberPage = await getCardPage(db, member, cover.id);
      expect(memberPage.task).toMatchObject({
        description: "Use the blue",
        client: { type: "cover", told: null },
      });
      await addComment(db, member, cover.id, { body: textComment([{ type: "text", text: "Looks good" }]) });

      // Outsider not on the project still cannot see the card.
      await expect(getCardPage(db, outsider, cover.id)).rejects.toMatchObject({ status: 404 });

      // Non-account owner cannot edit client-controlled fields or move into client-managed stages.
      const page = await getCardPage(db, owner, cover.id);
      expect(page.task.client).toEqual({ type: "cover", told: null });
      expect(JSON.stringify(page)).not.toMatch(/PLANTED/);
      expect(JSON.stringify(await getMyWork(db, owner))).not.toMatch(/PLANTED/);

      await updateTask(db, owner, cover.id, { stage: "in_progress" });
      await updateTask(db, owner, cover.id, { stage: "review" });
      await updateTask(db, owner, cover.id, { stage: "in_progress" });

      for (const input of [{ title: "Jacket" }, { dueDate: "2031-02-01" }, { clientNextStep: "x" }]) {
        await expect(updateTask(db, owner, cover.id, input)).rejects.toMatchObject({ status: 403 });
      }
      for (const stage of ["waiting", "completed", "on_hold", "cancelled"]) {
        await expect(updateTask(db, owner, cover.id, { stage })).rejects.toMatchObject({
          status: 403,
        });
      }
    }));

  it("lets only account management mark card attachments on client work as sent to client", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const designer = await addStaff(db, "employee");
      const cover = await addClientWork(db, pm, project.id, { type: "cover", ownerId: designer.id });
      const internal = await createTask(db, pm, project.id, {
        title: "Sketches",
        estimatedHours: 1,
        priority: "medium",
        ownerId: designer.id,
      });

      const cardFile = await addAttachment(db, designer, cover.id, {
        name: "front.png",
        bytes: new Uint8Array([1, 2, 3]),
      });
      const comment = await addComment(db, designer, cover.id, {
        body: textComment([{ type: "text", text: "Note" }]),
      });
      const commentFile = await addAttachment(db, designer, cover.id, {
        name: "ref.png",
        bytes: new Uint8Array([4, 5]),
        commentId: comment.id,
      });
      const internalFile = await addAttachment(db, designer, internal.id, {
        name: "sketch.png",
        bytes: new Uint8Array([6]),
      });

      // Designer cannot mark sent.
      const before = await listAttachments(db, designer, cover.id);
      expect(before.find((a) => a.id === cardFile.id)).toMatchObject({
        sentToClientAt: null,
        canMarkSent: false,
      });
      expect(before.find((a) => a.id === commentFile.id)).toMatchObject({
        sentToClientAt: null,
        canMarkSent: false,
      });
      await expect(
        markAttachmentSent(db, designer, cardFile.id, { sent: true }),
      ).rejects.toMatchObject({ status: 403 });

      // Account management can mark a file on a comment as sent, never one on an internal card.
      await markAttachmentSent(db, pm, commentFile.id, { sent: true });
      await markAttachmentSent(db, pm, commentFile.id, { sent: false });
      await expect(
        markAttachmentSent(db, pm, internalFile.id, { sent: true }),
      ).rejects.toMatchObject({ status: 400 });

      // Account management marks and unmarks the client-work card file.
      const marked = await markAttachmentSent(db, pm, cardFile.id, { sent: true });
      expect(marked.sentToClientAt).toEqual(expect.any(String));
      const after = await listAttachments(db, pm, cover.id);
      expect(after.find((a) => a.id === cardFile.id)).toMatchObject({
        sentToClientAt: marked.sentToClientAt,
        canMarkSent: true,
      });
      expect(after.find((a) => a.id === commentFile.id)).toMatchObject({
        sentToClientAt: null,
        canMarkSent: true,
      });

      const unmarked = await markAttachmentSent(db, pm, cardFile.id, { sent: false });
      expect(unmarked.sentToClientAt).toBeNull();
    }));

  it("keeps client details off non-account views", () =>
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
      expect(JSON.stringify(page)).not.toMatch(/PLANTED/);
    }));

  it("stops asking for something once it is here", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const cover = await addClientWork(db, pm, project.id, {
        type: "cover",
        dueDate: "2031-01-01",
      });
      await updateTask(db, pm, cover.id, { stage: "waiting", clientNextStep: "Send your photo" });
      expect(await getClientWork(db, cover.id)).toMatchObject({
        status: "with_client",
        waitingOn: "client",
        clientNextStep: "Send your photo",
        dueDate: "2031-01-01",
      });
      await updateTask(db, pm, cover.id, { stage: "in_progress" });
      expect(await getClientWork(db, cover.id)).toMatchObject({
        waitingOn: "team",
        clientNextStep: null,
      });
    }));

  it("can have internal cards as parts of it, and no card as part of an internal one", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const cover = await addClientWork(db, pm, project.id, {
        type: "cover",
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
      const open = await addClientWork(db, pm, project.id, { type: "formatting" });
      const done = await addClientWork(db, pm, project.id, { type: "cover" });
      await sendToClient(db, done.id);
      await approveByClient(db, done.id);
      const next = await addStaff(db, "pm");
      await updateProject(db, pm, project.id, { pmId: next.id });
      expect((await getClientWork(db, open.id)).ownerId).toBe(next.id);
      expect((await getClientWork(db, done.id)).ownerId).toBe(pm.id);
    }));

  it("gives June no date while it is on hold", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await addClientWork(db, pm, project.id, {
        type: "cover",
        stage: "on_hold",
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
