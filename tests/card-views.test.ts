// What the board and card pages send, above all to someone limited to task work.
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { getCardPage, getTaskBoard, listMyBoards } from "../src/server/card-views";
import { saveHandoff } from "../src/server/handoff";
import { raiseConcern } from "../src/server/health";
import { createLead } from "../src/server/leads";
import { getMyWork } from "../src/server/my-work";
import { addPlan } from "../src/server/plans";
import { createProject, updateProject } from "../src/server/projects";
import { createTask, updateTask } from "../src/server/tasks";
import { logInteraction } from "../src/server/timeline";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const card = { title: "Set the type", estimatedHours: 2, priority: "medium" };

/** A project full of things only account management may see, with a card for an employee. */
async function loaded(db: Db) {
  const pm = await addStaff(db, "pm", { name: "Pat Manager" });
  const extra = await addStaff(db, "am", { name: "Ada Extra" });
  const primary = await addStaff(db, "am", { name: "Zed Primary" });
  const worker = await addStaff(db, "employee", { name: "Worker" });
  const client = await createLead(db, pm, {
    name: "PLANTED client",
    email: "planted@example.com",
    phone: "+1 555 0100",
    notes: "PLANTED lead note",
    paid: true,
  });
  const project = await createProject(db, pm, {
    clientId: client.id,
    bookTitle: "The Visible Book",
    pmId: pm.id,
    amId: primary.id,
    additionalAmIds: [extra.id],
    description: "Anyone on the project may read this.",
    tags: ["Memoir"],
    budgetCents: 98765400,
    platforms: "PLANTED platforms",
  });
  await addPlan(db, pm, project.id, { planCode: "marketing_gold_12m", agreedPriceCents: 765_400 });
  const cover = await addClientWork(db, pm, project.id, {
    type: "cover",
    dueDate: "2020-01-01",
    clientNextStep: "PLANTED client step",
    description: "Team notes on the cover card",
  });
  await raiseConcern(db, pm, project.id, { summary: "PLANTED concern", severity: "major" });
  await logInteraction(db, pm, project.id, { kind: "note", summary: "PLANTED note" });
  await saveHandoff(db, pm, project.id, { clientExpectations: "PLANTED expectation" });
  const hidden = await createProject(db, pm, { clientId: client.id, bookTitle: "PLANTED book" });
  const made = await createTask(db, pm, project.id, {
    ...card,
    ownerId: worker.id,
    relatedTaskId: cover.id,
  });
  return { pm, worker, client, project, hidden, cover, made };
}

const VALUES = /PLANTED|planted@example|555 0100|98765400|765400/;
/** For the board and card, not even the names of what is withheld. */
const WITHHELD = /PLANTED|planted@example|555 0100|98765400|765400|budget|clientName|health|concern/i;

describe("a board, as someone limited to task work gets it", () => {
  it("names the project, its team and its client work, and nothing private", () =>
    rolledBack(async (db) => {
      const { worker, project } = await loaded(db);
      const board = await getTaskBoard(db, worker, project.id);
      expect(board.project).toMatchObject({
        bookTitle: "The Visible Book",
        description: "Anyone on the project may read this.",
        tags: ["Memoir"],
        pmName: "Pat Manager",
        amNames: ["Zed Primary", "Ada Extra"],
        clientWork: [{ status: "not_started", dueDate: "2020-01-01", overdue: true }],
      });
      expect(Object.keys(board.project).sort()).toEqual(
        [
          "amNames", "bookTitle", "clientWork", "color", "description", "endDate",
          "estimatedHours", "icon", "id", "pmName", "stage", "startDate", "state", "tags",
        ],
      );
      expect(board.tasks.map((t) => t.title)).toEqual(["Cover", card.title]);
      expect(board.people).toMatchObject([
        { name: "Pat Manager", departments: [] },
        { name: "Worker", departments: ["writing"] },
      ]);
      expect(board.options).toMatchObject({ canCreate: false, owners: [], members: [] });
      expect(JSON.stringify(board)).not.toMatch(WITHHELD);
    }));

  it("does not exist for a project they are not on", () =>
    rolledBack(async (db) => {
      const { worker, hidden } = await loaded(db);
      await expect(getTaskBoard(db, worker, hidden.id)).rejects.toMatchObject({ status: 404 });
    }));

  it("is listed on their own page, with what is open on it", () =>
    rolledBack(async (db) => {
      const { pm, worker, project, made } = await loaded(db);
      const work = await getMyWork(db, worker);
      expect(work.boards).toMatchObject([
        { id: project.id, bookTitle: "The Visible Book", openCards: 2 },
      ]);
      expect(work.projects).toEqual([]);
      expect(JSON.stringify(work)).not.toMatch(VALUES);
      await updateTask(db, pm, made.id, { stage: "completed" });
      expect(await listMyBoards(db, worker)).toMatchObject([{ openCards: 1 }]);
      expect((await getMyWork(db, pm)).boards).toEqual([]);
    }));
});

describe("a card’s page", () => {
  it("shows the client work it is part of as it stands, and only this card’s activity", () =>
    rolledBack(async (db) => {
      const { pm, worker, made } = await loaded(db);
      await updateTask(db, pm, made.id, { stage: "completed" });
      const page = await getCardPage(db, worker, made.id);
      expect(page.partOf).toMatchObject({ status: "not_started", cancelled: false });
      expect(page.activity.map((a) => a.summary)).toEqual([
        'Task "Set the type": Stage changed from To Do to Completed',
        "Worker joined the project",
        'Task added for Worker: "Set the type"',
      ]);
      expect(page.activity[0].who).toBe("Pat Manager");
      expect(JSON.stringify(page)).not.toMatch(WITHHELD);
    }));

  it("does not exist for someone outside the project", () =>
    rolledBack(async (db) => {
      const { made } = await loaded(db);
      const outsider = await addStaff(db, "employee");
      await expect(getCardPage(db, outsider, made.id)).rejects.toMatchObject({ status: 404 });
    }));

  it("follows the project’s changes of name", () =>
    rolledBack(async (db) => {
      const { pm, project, made } = await loaded(db);
      await updateProject(db, pm, project.id, { bookTitle: "Renamed" });
      expect((await getCardPage(db, pm, made.id)).project.bookTitle).toBe("Renamed");
    }));
});
