// Step 2: bottlenecks, package inclusions, tasks, archiving and My work.
import { describe, expect, it } from "vitest";

import { addClientWork, type NewClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { dateIn } from "../src/lib/dates";
import type { StaffDto } from "../src/lib/domain";
import { getClientWork, listClientWork } from "../src/server/client-tasks";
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

const add = (db: Db, pm: StaffDto, projectId: string, values: Partial<NewClientWork> = {}) =>
  addClientWork(db, pm, projectId, { type: "cover", ...values });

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
        description: "SECRET-ONE",
      });
      await updateTask(db, pm, id, { description: "SECRET-TWO" });
      await createTask(db, pm, project.id, { title: "SECRET-TASK", estimatedHours: 1, priority: "medium" });
      const status = JSON.stringify(await getProjectStatus(db, project.id, NOW));
      expect(status).toContain("We will send the concept");
      expect(status).not.toMatch(/SECRET|internalNextStep/);
    }));
});

describe("who has the next move", () => {
  it("is the client, or the owner of the work, who starts as the PM", () =>
    rolledBack(async (db) => {
      const { pm, client, project } = await managedProject(db);
      const am = await addStaff(db, "am");
      const created = await add(db, pm, project.id);
      expect(created.ownerName).toBe(pm.name);
      await updateTask(db, pm, created.id, { ownerId: am.id });
      expect(await getClientWork(db, created.id)).toMatchObject({ ownerName: am.name });
      await updateTask(db, pm, created.id, { stage: "waiting", clientNextStep: "Send your photo" });
      expect(await getClientWork(db, created.id)).toMatchObject({ ownerName: client.name });
    }));

  it("records since when, starting again when it changes hands", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const { id, waitingSince } = await add(db, pm, project.id, { waitingSince: "2026-11-01" });
      expect(waitingSince).toBe("2026-11-01");
      const since = async (change: object) => {
        await updateTask(db, pm, id, change);
        return (await getClientWork(db, id)).waitingSince;
      };
      expect(await since({ stage: "in_progress" })).toBe("2026-11-01");
      expect(await since({ stage: "waiting", clientNextStep: "Send your photo" })).toBe(today());
      expect(await since({ stage: "on_hold" })).toBeNull();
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
      await add(db, pm, project.id, { version: 5, dueDate: "2026-11-01", stage: "on_hold" });
      const { bottleneck } = await getProjectStatus(db, project.id, NOW);
      expect(bottleneck).toMatchObject({ version: 3, overdue: true });
    }));
});

describe("cancelling", () => {
  it("removes a mistake from status, keeps it for staff, and can be undone", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      const { id } = await add(db, pm, project.id);
      await updateTask(db, pm, id, { stage: "cancelled" });
      expect(await getProjectStatus(db, project.id, NOW)).toMatchObject({
        deliverables: [],
        bottleneck: null,
      });
      expect(await listClientWork(db, project.id, { includeArchived: true })).toMatchObject([
        { id, archived: true },
      ]);
      await expect(updateTask(db, pm, id, { stage: "completed" })).rejects.toThrow(/first/);
      await updateTask(db, pm, id, { stage: "todo" });
      expect((await getProjectStatus(db, project.id, NOW)).deliverables).toHaveLength(1);
      const summaries = (await listTimeline(db, project.id)).map((e) => e.summary);
      expect(summaries).toEqual(
        expect.arrayContaining([
          'Task "Cover": Stage changed from To Do to Cancelled',
          'Task "Cover": Stage changed from Cancelled to To Do',
        ]),
      );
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

describe("client work names and types", () => {
  it("tells work of one type apart", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      for (const type of ["proofreading", "formatting", "illustrations"] as const) {
        await add(db, pm, project.id, { type });
      }
      await add(db, pm, project.id, { type: "other", name: "Copyright registration" });
      await add(db, pm, project.id, { type: "illustrations", name: "Chapter art" });
      const summaries = (await listTimeline(db, project.id)).map((e) => e.summary).join("\n");
      expect(summaries).toMatch(/Client work added for [^:]+: "Copyright registration"/);
      expect(summaries).toMatch(/Client work added for [^:]+: "Chapter art"/);
    }));

  it("requires a name for other", () =>
    rolledBack(async (db) => {
      const { pm, project } = await managedProject(db);
      await expect(add(db, pm, project.id, { type: "other" })).rejects.toThrow(/name/);
      const { id } = await add(db, pm, project.id, { type: "other", name: "ISBN" });
      await expect(updateTask(db, pm, id, { title: "Other" })).rejects.toThrow(/name/);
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
        { kind: "client", overdue: true, dueDate: "2026-11-20" },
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
