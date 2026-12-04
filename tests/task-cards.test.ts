// Task cards: who may add, change and move them, who is brought onto a project by
// them, what the timeline keeps, and that no card ever changes a deliverable.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { projectMembers, tasks, timelineEntries } from "../src/db/schema";
import type { StaffRole } from "../src/lib/roles";
import { canCreateCard, canEditCard, moveRefusal, TASK_STAGES } from "../src/lib/task-board";
import { callTool } from "../src/server/agent/dispatch";
import { startSimulatedSession } from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { createDeliverable, getDeliverable, updateDeliverable } from "../src/server/deliverables";
import { getMyWork } from "../src/server/my-work";
import { getCardOptions, createTask, listProjectTasks, updateTask } from "../src/server/tasks";
import { listTimeline } from "../src/server/timeline";
import { listVersions } from "../src/server/versions";
import { addManagedProject, addStaff, sendToClient, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const card = { title: "Set the type", estimatedHours: 2, priority: "medium" };

/** A project, a design head with two people, and someone from another team. */
async function team(db: Db) {
  const made = await addManagedProject(db);
  const head = await addStaff(db, "design_head", { name: "Head" });
  const report = (name: string) =>
    addStaff(db, "production_member", { name, department: "cover_design", reportsToId: head.id });
  const ivy = await report("Ivy");
  const jon = await report("Jon");
  const outsider = await addStaff(db, "employee", { name: "Outsider" });
  return { ...made, head, ivy, jon, outsider };
}

const onProject = async (db: Db, projectId: string) =>
  (await db.select().from(projectMembers).where(eq(projectMembers.projectId, projectId)))
    .map((m) => m.staffId)
    .sort();

const summaries = async (db: Db, projectId: string) =>
  (await listTimeline(db, projectId)).map((e) => e.summary);

describe("the rules", () => {
  const who = (role: StaffRole, id = "me") => ({ id, role });
  const held = { ownerId: "owner", members: [{ id: "member" }], stage: "in_progress" as const };

  it("lets managers and heads on the project add cards, and nobody else", () => {
    expect(canCreateCard(who("upseller"), false)).toBe(true);
    expect(canCreateCard(who("design_head"), true)).toBe(true);
    expect(canCreateCard(who("design_head"), false)).toBe(false);
    expect(canCreateCard(who("employee"), true)).toBe(false);
    expect(canCreateCard(who("front_seller"), true)).toBe(false);
  });

  it("lets managers and the head who owns a card edit it", () => {
    expect(canEditCard(who("ceo"), held)).toBe(true);
    expect(canEditCard(who("design_head", "owner"), held)).toBe(true);
    expect(canEditCard(who("design_head", "member"), held)).toBe(false);
    expect(canEditCard(who("employee", "owner"), held)).toBe(false);
  });

  it("lets members move work along, but only managers and the owner close or reopen it", () => {
    for (const stage of TASK_STAGES.filter((s) => s !== held.stage)) {
      const closing = stage === "completed" || stage === "cancelled";
      expect(moveRefusal(who("project_manager_sales"), held, stage)).toBeNull();
      expect(moveRefusal(who("employee", "owner"), held, stage)).toBeNull();
      expect(moveRefusal(who("employee", "member"), held, stage) === null).toBe(!closing);
      expect(moveRefusal(who("employee", "someone"), held, stage)).not.toBeNull();
    }
    const done = { ...held, stage: "completed" as const };
    expect(moveRefusal(who("employee", "member"), done, "todo")).toMatch(/reopen/);
    expect(moveRefusal(who("employee", "owner"), done, "todo")).toBeNull();
  });
});

describe("adding a card", () => {
  it("needs a name, an estimate and a priority", () =>
    rolledBack(async (db) => {
      const { pm, project } = await team(db);
      const add = (values: object) => createTask(db, pm, project.id, values);
      await expect(add({ ...card, title: " " })).rejects.toThrow(/name/i);
      await expect(add({ ...card, estimatedHours: undefined })).rejects.toThrow();
      await expect(add({ ...card, estimatedHours: 0 })).rejects.toThrow();
      await expect(add({ ...card, priority: undefined })).rejects.toThrow(/priority/i);
      await expect(add({ ...card, startDate: "2026-12-10", dueDate: "2026-12-01" })).rejects.toThrow(
        /end date/,
      );
      await expect(add(card)).resolves.toMatchObject({
        stage: "todo",
        ownerId: pm.id,
        estimatedHours: 2,
        members: [],
        createdByName: pm.name,
      });
    }));

  it("brings the owner and members onto the project, and says so on the card", () =>
    rolledBack(async (db) => {
      const { pm, project, ivy, jon } = await team(db);
      const made = await createTask(db, pm, project.id, {
        ...card,
        ownerId: ivy.id,
        memberIds: [jon.id, ivy.id],
      });
      expect(made.members.map((m) => m.name)).toEqual(["Jon"]);
      expect(await onProject(db, project.id)).toEqual([ivy.id, jon.id].sort());

      const entries = await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, made.id));
      expect(entries.map((e) => e.summary).sort()).toEqual([
        "Ivy, Jon joined the project",
        'Task added for Ivy: "Set the type", with Jon',
      ]);
      expect(entries.every((e) => !e.clientSafe)).toBe(true);

      // Already on it: nothing more to announce.
      await createTask(db, pm, project.id, { ...card, ownerId: ivy.id });
      expect((await summaries(db, project.id)).filter((s) => s.includes("joined"))).toHaveLength(1);
    }));

  it("is open to a department head only on a project they are on, for their own people", () =>
    rolledBack(async (db) => {
      const { pm, project, head, ivy, jon, outsider } = await team(db);
      await expect(createTask(db, head, project.id, card)).rejects.toMatchObject({ status: 404 });
      await createTask(db, pm, project.id, { ...card, ownerId: head.id });

      const options = await getCardOptions(db, head, project.id);
      expect(options.canCreate).toBe(true);
      expect(options.owners.map((p) => p.id)).toEqual([head.id]);
      expect(options.members.map((p) => p.name)).toEqual(["Ivy", "Jon"]);

      await expect(createTask(db, head, project.id, { ...card, ownerId: ivy.id })).rejects.toThrow(
        /yours/,
      );
      await expect(
        createTask(db, head, project.id, { ...card, memberIds: [outsider.id] }),
      ).rejects.toMatchObject({ status: 403 });
      const mine = await createTask(db, head, project.id, { ...card, memberIds: [ivy.id] });
      expect(await onProject(db, project.id)).toContain(ivy.id);

      await expect(
        updateTask(db, head, mine.id, { addMemberIds: [outsider.id] }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(updateTask(db, head, mine.id, { ownerId: jon.id })).rejects.toThrow(/owner/);
      await expect(
        updateTask(db, head, mine.id, { addMemberIds: [jon.id], removeMemberIds: [ivy.id] }),
      ).resolves.toMatchObject({ members: [{ id: jon.id }] });

      // On the project now, but an employee still adds nothing.
      await expect(createTask(db, ivy, project.id, card)).rejects.toMatchObject({ status: 403 });
    }));
});

describe("changing a card", () => {
  it("keeps to what each person may do", () =>
    rolledBack(async (db) => {
      const { pm, project, ivy, jon, outsider } = await team(db);
      const made = await createTask(db, pm, project.id, { ...card, memberIds: [ivy.id] });

      await expect(updateTask(db, ivy, made.id, { stage: "review" })).resolves.toMatchObject({
        stage: "review",
      });
      await expect(updateTask(db, ivy, made.id, { stage: "completed" })).rejects.toMatchObject({
        status: 403,
      });
      await expect(updateTask(db, ivy, made.id, { priority: "urgent" })).rejects.toMatchObject({
        status: 403,
      });
      await expect(updateTask(db, ivy, made.id, { addMemberIds: [jon.id] })).rejects.toMatchObject({
        status: 403,
      });
      // Someone with no part in the project cannot even learn that the card exists.
      await expect(updateTask(db, outsider, made.id, { stage: "todo" })).rejects.toMatchObject({
        status: 404,
      });
      await expect(listProjectTasks(db, outsider, project.id)).rejects.toMatchObject({
        status: 404,
      });
    }));

  it("records every change against the card, without copying the description", () =>
    rolledBack(async (db) => {
      const { pm, project, ivy } = await team(db);
      const made = await createTask(db, pm, project.id, card);
      await updateTask(db, pm, made.id, {
        description: "PLANTED wording",
        priority: "high",
        ownerId: ivy.id,
        stage: "waiting",
      });
      const entries = await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, made.id));
      const change = entries.find((e) => e.kind === "record_change" && e.changes)!;
      expect(change.summary).toContain("Priority changed from Medium to High");
      expect(change.summary).toContain("Stage changed from To Do to Waiting for Feedback");
      expect(change.summary).toContain(`Owner changed from ${pm.name} to Ivy`);
      expect(change.summary).toContain("Description edited");
      expect(JSON.stringify(entries)).not.toContain("PLANTED");
      expect((await listTimeline(db, project.id)).every((e) => e.taskId === made.id || !e.taskId)).toBe(
        true,
      );

      const before = entries.length;
      await updateTask(db, pm, made.id, { priority: "high" });
      expect(
        await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, made.id)),
      ).toHaveLength(before);
    }));

  it("leaves the deliverable it is about exactly as it was", () =>
    rolledBack(async (db) => {
      const { pm, project } = await team(db);
      const cover = await createDeliverable(db, pm, project.id, { type: "cover", waitingOn: "team" });
      await sendToClient(db, cover.id);
      const state = async () => ({
        deliverable: await getDeliverable(db, cover.id),
        versions: await listVersions(db, cover.id),
      });
      const before = await state();

      const made = await createTask(db, pm, project.id, { ...card, deliverableId: cover.id });
      for (const stage of ["completed", "todo", "cancelled"]) {
        await updateTask(db, pm, made.id, { stage });
      }
      expect(await state()).toEqual(before);
      expect(before.deliverable.review).toBe("sent");
    }));

  it("refuses a deliverable from another project", () =>
    rolledBack(async (db) => {
      const { pm, project } = await team(db);
      const other = await addManagedProject(db, "Another");
      const theirs = await createDeliverable(db, other.pm, other.project.id, {
        type: "cover",
        waitingOn: "team",
      });
      await expect(
        createTask(db, pm, project.id, { ...card, deliverableId: theirs.id }),
      ).rejects.toThrow(/not on this project/);
    }));
});

describe("who ends up on a project", () => {
  it("includes whoever is given a deliverable there", () =>
    rolledBack(async (db) => {
      const { pm, project, ivy, jon } = await team(db);
      const cover = await createDeliverable(db, pm, project.id, {
        type: "cover",
        waitingOn: "team",
        ownerId: ivy.id,
      });
      await updateDeliverable(db, pm, cover.id, { ownerId: jon.id });
      expect(await onProject(db, project.id)).toEqual([ivy.id, jon.id].sort());
      expect(await summaries(db, project.id)).toEqual(
        expect.arrayContaining(["Ivy joined the project", "Jon joined the project"]),
      );
    }));

  it("shows each person their own unfinished cards in My work", () =>
    rolledBack(async (db) => {
      const { pm, project, ivy, jon } = await team(db);
      const made = await createTask(db, pm, project.id, {
        ...card,
        ownerId: ivy.id,
        memberIds: [jon.id],
      });
      expect((await getMyWork(db, ivy)).tasks).toMatchObject([{ id: made.id, canFinish: true }]);
      expect((await getMyWork(db, jon)).tasks).toMatchObject([{ id: made.id, canFinish: false }]);
      await updateTask(db, ivy, made.id, { stage: "completed" });
      expect((await getMyWork(db, jon)).tasks).toEqual([]);
    }));
});

describe("a card a voice agent makes", () => {
  it("is high priority, linked to the timeline, and kept from others in the departments", () =>
    rolledBack(async (db) => {
      const { pm, project, ivy } = await team(db);
      const admin = await addStaff(db, "admin");
      const env = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40) };
      await setFlowSwitch(db, admin, "status_update", { enabled: true });
      const { token } = await startSimulatedSession(
        db,
        admin,
        { projectId: project.id, flow: "status_update" },
        { env },
      );
      await callTool(
        db,
        { token, tool: "record_consent", input: { aiAccepted: true, recordingAccepted: true } },
        { env },
      );
      await callTool(
        db,
        { token, tool: "log_open_question", input: { question: "Can the cover be blue?" } },
        { env },
      );

      const [made] = await db.select().from(tasks).where(eq(tasks.projectId, project.id));
      expect(made).toMatchObject({
        stage: "todo",
        priority: "high",
        estimatedHours: 0.5,
        assigneeId: pm.id,
      });
      const linked = await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, made.id));
      expect(linked[0].summary).toContain("Can the cover be blue?");
      expect(linked[0].recordedByType).toBe("agent");

      // Ivy is on the project through a card of her own.
      await createTask(db, pm, project.id, { ...card, ownerId: ivy.id });
      expect((await listProjectTasks(db, ivy, project.id)).map((t) => t.title)).toEqual([card.title]);
      await expect(updateTask(db, ivy, made.id, { stage: "in_progress" })).rejects.toMatchObject({
        status: 404,
      });
      await updateTask(db, pm, made.id, { addMemberIds: [ivy.id] });
      expect(await listProjectTasks(db, ivy, project.id)).toHaveLength(2);
    }));
});
