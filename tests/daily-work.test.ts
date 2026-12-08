// Step 2: bottlenecks, package inclusions, tasks, archiving and My work.
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { dateIn } from "../src/lib/dates";
import type { StaffDto } from "../src/lib/domain";
import {
  createDeliverable,
  listDeliverables,
  setDeliverableArchived,
  updateDeliverable,
} from "../src/server/deliverables";
import { getMyWork } from "../src/server/my-work";
import { createProject, updateProject } from "../src/server/projects";
import { updateStaff } from "../src/server/staff";
import { getProjectStatus } from "../src/server/status";
import { createTask, updateTask } from "../src/server/tasks";
import { businessTimeZone } from "../src/server/time-zone";
import { listTimeline } from "../src/server/timeline";
import { addProject, addStaff, approveByClient, sendToClient, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const NOW = new Date("2026-12-02T12:00:00Z");
const today = () => dateIn(businessTimeZone(), new Date());

const add = (db: Db, pm: StaffDto, projectId: string, values: object = {}) =>
  createDeliverable(db, pm, projectId, { type: "cover", waitingOn: "team", ...values });

/** A project that the given staff member manages. */
async function managedProject(db: Db) {
  const made = await addProject(db);
  const project = await updateProject(db, made.pm, made.project.id, { pmId: made.pm.id });
  return { ...made, project };
}

describe("internal notes", () => {
  it("never reach project status", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const { id } = await add(db, pm, project.id, {
        clientNextStep: "We will send the concept",
        internalNextStep: "SECRET-ONE",
      });
      await updateDeliverable(db, pm, id, { internalNextStep: "SECRET-TWO" });
      await createTask(db, pm, project.id, { title: "SECRET-TASK", estimatedHours: 1, priority: "medium" });
      const status = JSON.stringify(await getProjectStatus(db, project.id, NOW));
      expect(status).toContain("We will send the concept");
      expect(status).not.toMatch(/SECRET|internalNextStep/);
    }));
});

describe("who has the next move", () => {
  it("is the client, the follow-up owner, or else the PM", () =>
    rolledBack(async (db) => {
      const { pm, client, project } = await managedProject(db);
      const am = await addStaff(db, "am");
      const created = await add(db, pm, project.id);
      expect(created.ownerName).toBe(pm.name);
      expect(await updateDeliverable(db, pm, created.id, { ownerId: am.id })).toMatchObject({
        ownerName: am.name,
      });
      expect(await updateDeliverable(db, pm, created.id, { waitingOn: "client" })).toMatchObject({
        ownerName: client.name,
      });
    }));

  it("records since when, and lets it be corrected", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const { id, waitingSince } = await add(db, pm, project.id, { waitingSince: "2026-11-01" });
      expect(waitingSince).toBe("2026-11-01");
      const edit = (values: object) => updateDeliverable(db, pm, id, values);
      expect((await edit({ status: "in_progress" })).waitingSince).toBe("2026-11-01");
      expect((await edit({ waitingOn: "client" })).waitingSince).toBe(today());
      expect((await edit({ waitingSince: "2026-11-15" })).waitingSince).toBe("2026-11-15");
      expect((await edit({ waitingOn: "nobody" })).waitingSince).toBeNull();
      await expect(edit({ waitingOn: "team", waitingSince: "2999-01-01" })).rejects.toThrow(
        /future/,
      );
    }));
});

describe("current bottleneck", () => {
  it("is the earliest due thing someone is waiting on", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      await add(db, pm, project.id, { version: 1 });
      await add(db, pm, project.id, { version: 2, dueDate: "2026-12-20" });
      await add(db, pm, project.id, { version: 3, dueDate: "2026-11-20" });
      const done = await add(db, pm, project.id, { version: 4 });
      await sendToClient(db, done.id, { dueDate: "2026-11-01" });
      await approveByClient(db, done.id);
      // On hold, so nobody is waiting on it.
      await add(db, pm, project.id, { version: 5, dueDate: "2026-11-01", status: "on_hold", waitingOn: "nobody" });
      const { bottleneck } = await getProjectStatus(db, project.id, NOW);
      expect(bottleneck).toMatchObject({ version: 3, overdue: true });
    }));
});

describe("archiving", () => {
  it("removes a mistake from status, keeps it for staff, and can be undone", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const { id } = await add(db, pm, project.id);
      await setDeliverableArchived(db, pm, id, { archived: true });
      expect(await getProjectStatus(db, project.id, NOW)).toMatchObject({
        deliverables: [],
        bottleneck: null,
      });
      expect(await listDeliverables(db, project.id, { includeArchived: true })).toMatchObject([
        { id, archived: true },
      ]);
      await expect(updateDeliverable(db, pm, id, { dueDate: "2026-12-20" })).rejects.toThrow(
        /Restore/,
      );
      await setDeliverableArchived(db, pm, id, { archived: false });
      expect((await getProjectStatus(db, project.id, NOW)).deliverables).toHaveLength(1);
      const summaries = (await listTimeline(db, project.id)).map((e) => e.summary);
      expect(summaries).toEqual(expect.arrayContaining(["Cover v1 archived", "Cover v1 restored"]));
    }));
});

describe("package inclusions", () => {
  it("tells apart not confirmed from none, and records changes", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      expect(project.revisionRounds).toBeNull();
      await updateProject(db, pm, project.id, { revisionRounds: 0, platforms: "KDP" });
      const status = await getProjectStatus(db, project.id, NOW);
      expect(status.project).toMatchObject({
        revisionPolicy: "limited",
        revisionRounds: 0,
        platforms: "KDP",
      });
      const summaries = (await listTimeline(db, project.id)).map((e) => e.summary);
      expect(summaries).toContain(
        'Revision rule changed from none to A set number; Revision rounds changed from none to 0; Platforms changed from none to "KDP"',
      );
    }));

  it("records unlimited revisions, which carry no number", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const edit = (values: object) => updateProject(db, pm, project.id, values);
      await edit({ revisionRounds: 2 });
      expect(await edit({ revisionPolicy: "unlimited" })).toMatchObject({
        revisionPolicy: "unlimited",
        revisionRounds: null,
      });
      await expect(edit({ revisionPolicy: "unlimited", revisionRounds: 2 })).rejects.toThrow(
        /Only a set number/,
      );
      await expect(edit({ revisionPolicy: "limited" })).rejects.toThrow(/how many/);
    }));
});

describe("deliverable names and types", () => {
  it("tells deliverables of one type apart", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      for (const type of ["proofreading", "formatting", "illustrations"]) {
        await add(db, pm, project.id, { type });
      }
      await add(db, pm, project.id, { type: "other", name: "Copyright registration" });
      await add(db, pm, project.id, { type: "illustrations", name: "Chapter art" });
      const summaries = (await listTimeline(db, project.id)).map((e) => e.summary).join("\n");
      expect(summaries).toContain("Copyright registration v1 added");
      expect(summaries).toContain("Illustrations: Chapter art v1 added");
    }));

  it("requires a name for other", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      await expect(add(db, pm, project.id, { type: "other" })).rejects.toThrow(/name/);
      const { id } = await add(db, pm, project.id, { type: "other", name: "ISBN" });
      await expect(updateDeliverable(db, pm, id, { name: "" })).rejects.toThrow(/name/);
    }));
});

describe("tasks", () => {
  it("are recorded internally and leave My work once done", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const task = await createTask(db, pm, project.id, {
        title: "Chase approval",
        estimatedHours: 1,
        priority: "medium",
        dueDate: "2026-11-20",
      });
      expect((await getMyWork(db, pm, NOW)).tasks).toMatchObject([{ overdue: true }]);
      await updateTask(db, pm, task.id, { stage: "completed" });
      expect((await getMyWork(db, pm, NOW)).tasks).toEqual([]);
      const timeline = await listTimeline(db, project.id);
      expect(timeline.every((e) => !e.clientSafe)).toBe(true);
      expect(timeline.map((e) => e.summary)).toContain(
        'Task "Chase approval": Stage changed from To Do to Completed',
      );
    }));

  it("cannot be given to someone who has left", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const admin = await addStaff(db, "admin");
      const gone = await addStaff(db, "pm");
      await updateStaff(db, admin, gone.id, { isActive: false });
      await expect(
        createTask(db, pm, project.id, { title: "X", ownerId: gone.id, estimatedHours: 1, priority: "medium" }),
      ).rejects.toThrow(/not an active/);
    }));
});

describe("My work", () => {
  it("lists my projects with the most urgent first, and what needs attention", () =>
    rolledBack(async (db) => {
      const { pm, client, project: later } = await managedProject(db);
      const make = (bookTitle: string, extra: object = {}) =>
        createProject(db, pm, { clientId: client.id, bookTitle, pmId: pm.id, ...extra });
      const urgent = await make("Urgent");
      const quiet = await make("Quiet");
      await make("Finished", { state: "completed" });
      await add(db, pm, later.id, { dueDate: "2026-12-20" });
      await add(db, pm, urgent.id, { dueDate: "2026-11-20" });
      await createTask(db, pm, quiet.id, {
        title: "Due today",
        estimatedHours: 1,
        priority: "medium",
        dueDate: "2026-12-02",
      });

      const work = await getMyWork(db, pm, NOW);
      expect(work.projects.map((p) => p.project.bookTitle)).toEqual([
        "Urgent",
        "Test Book",
        "Quiet",
      ]);
      expect(work.projects[2].openTasks).toBe(1);
      expect(work.attention).toMatchObject([
        { kind: "deliverable", overdue: true, dueDate: "2026-11-20" },
        { kind: "task", overdue: false, title: "Due today" },
      ]);
    }));

  it("includes a project where I only own a deliverable, showing only my part", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const helper = await addStaff(db, "am");
      await add(db, pm, project.id, { version: 1, dueDate: "2026-11-01" });
      expect((await getMyWork(db, helper, NOW)).projects).toEqual([]);
      await add(db, pm, project.id, { version: 2, dueDate: "2026-11-20", ownerId: helper.id });
      const work = await getMyWork(db, helper, NOW);
      expect(work.projects).toHaveLength(1);
      expect(work.attention).toMatchObject([{ title: "Cover v2" }]);
    }));
});
