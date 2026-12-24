import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "../src/db/client";
import { erpLinks, erpState, projects, taskChecklists, taskMembers, tasks, timelineEntries } from "../src/db/schema";
import type { ErpEvent, ErpSnapshot, ErpSource, ErpTask, ErpWriter } from "../src/server/erp/client";
import { importProject } from "../src/server/erp/import";
import { setSending, syncErp } from "../src/server/erp/sync";
import { addAttachment, listAttachments, removeAttachment } from "../src/server/attachments";
import { addComment, deleteComment, listComments, updateComment } from "../src/server/comments";
import { addSystemCard } from "../src/server/system-cards";
import { createTask, updateTask } from "../src/server/tasks";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const at = "2026-12-20T10:00:00+00:00";
/** After anything done in this test, so the log calls the card changed there. */
const soon = () => new Date(Date.now() + 60_000).toISOString();

const STAGES = [
  "Project Onboarded", "To Do", "In Progress", "QA / Review", "Revisions", "Waiting for Feedback",
  "Ready for Client", "Completed", "On Hold", "Cancelled",
].map((name, i) => ({ id: i + 1, name }));

type Write = { method: string; path: string; body: Record<string, unknown>; as?: number };

/** An ERP that applies what it is sent, and refuses an edit that is out of date. */
async function linked(db: Db) {
  const admin = await addStaff(db, "admin");
  const pm = await addStaff(db, "pm");
  const writer = await addStaff(db, "employee");
  const other = await addStaff(db, "employee");
  const erpId = 100_000 + Math.floor(Math.random() * 1_000_000_000);
  const staff = [
    { id: 11, person: pm },
    { id: 12, person: writer },
    { id: 13, person: other },
  ];
  const named = (id: number) => ({ id, name: staff.find((s) => s.id === id)!.person.name });
  const card: ErpTask = {
    id: erpId + 1,
    name: "Draft the book",
    description: "First draft",
    stage: STAGES[1],
    priority: "medium",
    owner: named(12),
    assignees: [named(12)],
    start_date: "2026-12-01",
    end_date: "2026-12-20",
    estimated_hours: 0,
    version: "v1",
    created_at: at,
    last_activity_at: at,
    deleted_at: null,
    checklist: [{ id: erpId + 2, name: "Outline", is_done: false, updated_at: at }],
    files: [],
    comments: [],
  };
  const snapshot: ErpSnapshot = {
    as_of_event_id: 100,
    project: {
      id: erpId,
      name: "Jane Doe - P1",
      status: "in_progress",
      url: null,
      project_manager: named(11),
      deleted_at: null,
      description: null,
      start_date: "2026-12-01",
      end_date: "2027-01-31",
      estimated_hours: null,
      tags: [],
      version: "p1",
      members: [named(11), named(12)],
      milestones: [],
    },
    tasks: [card],
  };
  const log: ErpEvent[] = [];
  const writes: Write[] = [];
  let made = erpId + 100;

  const erp: ErpSource & ErpWriter = {
    me: async () => ({ company: "Test Co", environment: "staging" }),
    users: async () => staff.map((s) => ({ id: s.id, name: s.person.name, email: s.person.email, role: "Employee", is_active: true })),
    projects: async () => [snapshot.project],
    snapshot: async () => structuredClone(snapshot),
    contact: async () => ({ name: "Jane Doe", email: `${randomUUID()}@example.com`, phone: null }),
    file: async () => new Uint8Array(),
    changes: async (after = 0) => ({ events: log.filter((e) => e.id > after), next: log.at(-1)?.id ?? after, more: false }),
    stages: async () => STAGES,
    write: async <T>(method: string, path: string, input?: unknown, as?: number) => {
      const body = (input ?? {}) as Record<string, unknown>;
      writes.push({ method, path, body, ...(as !== undefined && { as }) });
      const ok = (data: unknown) => ({ ok: true as const, data: structuredClone(data) as T });
      const parts = path.split("/").slice(1);
      if (parts[0] === "projects") {
        if (body.status) snapshot.project.status = body.status as string;
        snapshot.project.version = randomUUID();
        return ok(snapshot.project);
      }
      if (path === "/tasks") {
        const added: ErpTask = {
          ...card,
          id: ++made,
          external_id: body.external_id as string,
          name: body.name as string,
          stage: STAGES.find((s) => s.id === body.stage_id) ?? STAGES[0],
          owner: body.owner_id ? named(body.owner_id as number) : null,
          assignees: [],
          version: "new",
          checklist: [],
        };
        snapshot.tasks.push(added);
        return ok(added);
      }
      const target = snapshot.tasks.find((t) => t.id === Number(parts[1]))!;
      const itemId = Number(parts[3]);
      if (parts[2] === "files") {
        if (method === "DELETE") {
          target.files = target.files.filter((f) => f.id !== itemId);
          return ok({ id: itemId });
        }
        if (String(body.file_name).endsWith(".zip")) {
          return { ok: false as const, status: 422, code: "validation_failed", message: "Archives are not allowed" };
        }
        const file = {
          id: ++made,
          external_id: body.external_id as string,
          name: body.file_name as string,
          size_bytes: 5,
          uploaded_by: null,
          created_at: at,
          comment_id: null,
        };
        target.files.push(file);
        return ok(file);
      }
      if (parts[2] === "comments") {
        if (method === "DELETE") {
          target.comments = target.comments.filter((c) => c.id !== itemId);
          return ok({ id: itemId });
        }
        const existing = target.comments.find((c) => c.id === itemId);
        const said = {
          id: existing?.id ?? ++made,
          external_id: (body.external_id as string) ?? existing?.external_id,
          body_text: body.comment as string,
          mention_user_ids: body.mention_user_ids as number[],
          by: as ? named(as) : { id: 40, name: "Company" },
          version: randomUUID(),
          created_at: at,
        };
        if (existing) Object.assign(existing, said);
        else target.comments.push(said);
        return ok(said);
      }
      if (parts[2] === "checklist") {
        if (method === "POST") {
          const item = { id: ++made, name: body.name as string, is_done: body.is_done as boolean };
          target.checklist.push(item);
          return ok(item);
        }
        if (method === "DELETE") target.checklist = target.checklist.filter((i) => i.id !== Number(parts[3]));
        else Object.assign(target.checklist.find((i) => i.id === Number(parts[3]))!, { name: body.name, is_done: body.is_done });
        return ok({ id: Number(parts[3]) });
      }
      if (body.expected_version && body.expected_version !== target.version) {
        return { ok: false as const, status: 409, code: "stale_record", message: "Changed since you read it" };
      }
      if (parts[2] === "stage") target.stage = STAGES.find((s) => s.id === body.stage_id)!;
      else if (parts[2] === "assignees") {
        const id = Number(parts[3]);
        target.assignees = method === "PUT" ? [...target.assignees, named(id)] : target.assignees.filter((p) => p.id !== id);
      } else {
        if (body.name) target.name = body.name as string;
        if (body.priority) target.priority = body.priority as string;
        if (body.owner_id) target.owner = named(body.owner_id as number);
      }
      target.version = randomUUID();
      return ok(target);
    },
  };

  const { projectId } = await importProject(db, admin, erp, erpId);
  const [task] = await db.select().from(tasks).where(eq(tasks.projectId, projectId));
  await syncErp(db, erp);

  /** A round, and what it wrote. */
  const round = async () => {
    writes.length = 0;
    const result = await syncErp(db, erp);
    expect(result.errors).toEqual([]);
    return [...writes];
  };
  /** Cards are created only when added after the switch, which in one transaction shares its clock. */
  const on = () => setSending(db, true, new Date(Date.now() - 60_000));
  const add = (title: string) =>
    createTask(db, admin, projectId, { title, ownerId: writer.id, priority: "high", estimatedHours: 0.5, dueDate: "2026-12-30" });
  const changedThere = (type: string, changes: Record<string, unknown>, when: string) => {
    card.version = randomUUID();
    log.push({ id: 101 + log.length, type, occurred_at: when, is_own: false, resource: { project_id: erpId, task_id: card.id }, changes });
  };

  return { admin, pm, writer, other, erp, erpId, snapshot, card, projectId, task, writes, round, on, add, changedThere };
}

const doc = (text: string, mention?: { id: string; label: string }) => ({
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text }, ...(mention ? [{ type: "mention", attrs: mention }] : [])] },
  ],
});
const paths = (sent: Write[]) => sent.map((w) => `${w.method} ${w.path}`);

const item = (db: Db, taskId: string) => db.select().from(taskChecklists).where(eq(taskChecklists.taskId, taskId));

describe("sending to the ERP", () => {
  test("off, nothing is written; switched on, only what changes from then", () =>
    rolledBack(async (db) => {
      const { admin, card, task, round, on } = await linked(db);
      await updateTask(db, admin, task.id, { title: "Changed while off" });
      expect(await round()).toEqual([]);

      await on();
      // Neither the earlier edit nor the hours the import filled in for itself.
      expect(await round()).toEqual([]);

      await updateTask(db, admin, task.id, { priority: "urgent" });
      expect(await round()).toEqual([
        { method: "PATCH", path: `/tasks/${card.id}`, body: { priority: "critical", expected_version: "v1" } },
      ]);
      expect(await round()).toEqual([]);
      expect(card.name).toBe("Draft the book");
    }));

  test("stages go by name; published is Completed there, archived is Cancelled", () =>
    rolledBack(async (db) => {
      const { admin, card, task, round, on } = await linked(db);
      await on();
      await updateTask(db, admin, task.id, { stage: "review" });
      await round();
      expect(card.stage!.name).toBe("QA / Review");

      await db.update(tasks).set({ stage: "published" }).where(eq(tasks.id, task.id));
      await round();
      expect(card.stage!.name).toBe("Completed");

      await db.update(tasks).set({ archivedAt: new Date(), archivedById: admin.id }).where(eq(tasks.id, task.id));
      await round();
      expect(card.stage!.name).toBe("Cancelled");
      expect(await round()).toEqual([]);
    }));

  test("a card added here is created once; the CRM's own chores and older cards are not", () =>
    rolledBack(async (db) => {
      const { admin, writer, erp, snapshot, projectId, round, add } = await linked(db);
      await add("Older than the switch");
      await setSending(db, true, new Date(Date.now() + 1000));
      expect(await round()).toEqual([]);

      await db.update(tasks).set({ createdAt: new Date(Date.now() + 5000) }).where(eq(tasks.title, "Older than the switch"));
      await addSystemCard(db, { projectId, title: "Chase the form", description: "x", ownerId: writer.id, dueDate: null }, new Date(Date.now() + 5000));
      await createTask(db, admin, projectId, { title: "Set the dates", ownerId: writer.id, priority: "high", estimatedHours: 1, dueDate: "2026-12-30" }, { internal: true });

      const sent = await round();
      expect(sent.map((w) => `${w.method} ${w.path}`)).toEqual(["POST /tasks"]);
      expect(sent[0].body).toMatchObject({ name: "Older than the switch", priority: "high", estimated_hours: 1, owner_id: 12 });
      expect(await round()).toEqual([]);
      // What we made there is never read back as a second card.
      await syncErp(db, erp, { full: true });
      expect(await db.select().from(tasks).where(eq(tasks.projectId, projectId))).toHaveLength(4);
      expect(snapshot.tasks).toHaveLength(2);
    }));

  test("a card made there whose link was lost is recognised as ours", () =>
    rolledBack(async (db) => {
      const { erp, projectId, round, on, add } = await linked(db);
      await on();
      const added = await add("Edit chapter one");
      await round();
      await db.delete(erpLinks).where(and(eq(erpLinks.kind, "card"), eq(erpLinks.localId, added.id)));

      await syncErp(db, erp, { full: true });
      expect(await db.select().from(tasks).where(eq(tasks.projectId, projectId))).toHaveLength(2);
    }));

  test("owner and other people follow, and someone the ERP does not know is left out", () =>
    rolledBack(async (db) => {
      const { admin, other, card, task, round, on } = await linked(db);
      await on();
      await updateTask(db, admin, task.id, { ownerId: other.id });
      await round();
      expect(card.owner!.id).toBe(13);

      const stranger = await addStaff(db, "employee");
      await updateTask(db, admin, task.id, { ownerId: stranger.id });
      expect((await round()).filter((w) => "owner_id" in w.body)).toEqual([]);
      expect(card.owner!.id).toBe(13);
    }));

  test("checklist items are ticked, added and removed", () =>
    rolledBack(async (db) => {
      const { admin, card, task, round, on } = await linked(db);
      await on();
      const [first] = await item(db, task.id);
      await db.update(taskChecklists).set({ completedAt: new Date(), completedById: admin.id }).where(eq(taskChecklists.id, first.id));
      await db.insert(taskChecklists).values({
        taskId: task.id,
        title: "Proofread",
        position: "a5",
        createdById: admin.id,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await round();
      expect(card.checklist.map((i) => [i.name, i.is_done])).toEqual([["Outline", true], ["Proofread", false]]);
      expect(await round()).toEqual([]);

      await db.delete(taskChecklists).where(eq(taskChecklists.id, first.id));
      await round();
      expect(card.checklist.map((i) => i.name)).toEqual(["Proofread"]);
    }));

  test("an edit of ours that the ERP has moved past is settled, then sent", () =>
    rolledBack(async (db) => {
      const { admin, card, task, writes, erp, round, on, changedThere } = await linked(db);
      await on();
      await updateTask(db, admin, task.id, { priority: "low" });
      // Changed there before we read it: the edit is refused and nothing is lost.
      card.name = "Renamed there";
      card.version = "moved on";
      writes.length = 0;
      expect((await syncErp(db, erp)).errors).toEqual([]);
      expect(card.priority).toBe("medium");

      changedThere("task.updated", { name: {} }, soon());
      await round();
      expect(card.priority).toBe("low");
      expect(card.name).toBe("Renamed there");
      expect((await db.select().from(tasks).where(eq(tasks.id, task.id)))[0].title).toBe("Renamed there");
    }));

  test("an edit refused with nothing in the log is read again and sent", () =>
    rolledBack(async (db) => {
      const { admin, card, task, erp, round, on } = await linked(db);
      await on();
      await updateTask(db, admin, task.id, { priority: "low" });
      card.version = "moved on quietly";
      await syncErp(db, erp);
      expect(card.priority).toBe("medium");

      await round();
      expect(card.priority).toBe("low");
    }));

  test("where ours is the later change to the same field, it is sent over theirs", () =>
    rolledBack(async (db) => {
      const { admin, card, task, round, on, changedThere } = await linked(db);
      await on();
      await updateTask(db, admin, task.id, { priority: "low" });
      card.priority = "high";
      changedThere("task.updated", { priority: {} }, new Date(Date.now() - 3_600_000).toISOString());

      await round();
      expect(card.priority).toBe("low");
      expect((await db.select().from(tasks).where(eq(tasks.id, task.id)))[0].priority).toBe("low");
    }));

  test("a project's status follows", () =>
    rolledBack(async (db) => {
      const { snapshot, projectId, round, on } = await linked(db);
      await on();
      await db.update(projects).set({ state: "on_hold" }).where(eq(projects.id, projectId));
      await round();
      expect(snapshot.project.status).toBe("on_hold");
      expect(await round()).toEqual([]);
    }));
});

describe("comments and files", () => {
  test("a comment goes once, under its writer, and calls the same person there", () =>
    rolledBack(async (db) => {
      const { admin, writer, pm, other, erp, card, task, round, on } = await linked(db);
      // Only someone who can see the card may be called on it.
      await db.insert(taskMembers).values({ taskId: task.id, staffId: other.id });
      await addComment(db, writer, task.id, { body: doc("Written before the switch") });
      await on();
      await db.update(erpLinks).set({ synced: null }).where(eq(erpLinks.kind, "comment"));
      await db.execute(sql`update comments set created_at = now() - interval '1 hour'`);
      await addComment(db, writer, task.id, { body: doc("Ready for you ", { id: other.id, label: other.name }) });

      const sent = await round();
      expect(paths(sent)).toEqual([`POST /tasks/${card.id}/comments`]);
      expect(sent[0]).toMatchObject({ as: 12, body: { comment: `Ready for you @${other.name}`, mention_user_ids: [13] } });
      expect(await round()).toEqual([]);
      await syncErp(db, erp, { full: true });
      expect(await listComments(db, admin, task.id)).toHaveLength(2);

      // Someone the ERP does not know writes under the company, with their name said.
      const stranger = await addStaff(db, "admin");
      await addComment(db, stranger, task.id, { body: doc("Looks good") });
      const [from] = await round();
      expect(from).toMatchObject({ body: { comment: `${stranger.name}: Looks good` } });
      expect(from.as).toBeUndefined();
      expect(pm.id).toBeTruthy();
    }));

  test("our edit and our deletion are passed on", () =>
    rolledBack(async (db) => {
      const { writer, card, task, round, on } = await linked(db);
      await on();
      const { id } = await addComment(db, writer, task.id, { body: doc("First words") });
      await round();

      await updateComment(db, writer, id, { body: doc("Better words") });
      expect((await round())[0]).toMatchObject({ method: "PATCH", body: { comment: "Better words" } });
      expect(card.comments.map((c) => c.body_text)).toEqual(["Better words"]);
      expect(await round()).toEqual([]);

      await deleteComment(db, writer, id);
      expect((await round()).map((w) => w.method)).toEqual(["DELETE"]);
      expect(card.comments).toEqual([]);
      expect(await round()).toEqual([]);
    }));

  test("a file goes before its comment, is never brought back, and is taken down with ours", () =>
    rolledBack(async (db) => {
      const { admin, writer, erp, card, task, round, on } = await linked(db);
      await on();
      const { id } = await addComment(db, writer, task.id, { body: doc("The cover") });
      const file = await addAttachment(db, writer, task.id, { name: "cover.txt", bytes: new TextEncoder().encode("hello"), commentId: id });

      const sent = await round();
      expect(paths(sent)).toEqual([`POST /tasks/${card.id}/files`, `POST /tasks/${card.id}/comments`]);
      expect(sent[0]).toMatchObject({ as: 12, body: { file_name: "cover.txt", file_base64: Buffer.from("hello").toString("base64") } });
      expect(sent[1].body.file_ids).toEqual([card.files[0].id]);
      await syncErp(db, erp, { full: true });
      expect(await listAttachments(db, admin, task.id)).toHaveLength(1);

      await removeAttachment(db, writer, file.id);
      expect((await round()).map((w) => w.method)).toEqual(["DELETE"]);
      expect(card.files).toEqual([]);
    }));

  test("what the ERP will not take is said once and left", () =>
    rolledBack(async (db) => {
      const { writer, task, round, on } = await linked(db);
      await on();
      await addAttachment(db, writer, task.id, { name: "all.zip", bytes: new TextEncoder().encode("hello") });
      expect(await round()).toHaveLength(1);
      expect(await round()).toEqual([]);
      const said = await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, task.id));
      expect(said.filter((e) => e.summary.startsWith("Not sent to the ERP: the file all.zip"))).toHaveLength(1);
    }));

  test("a card edit carries the name of whoever made it", () =>
    rolledBack(async (db) => {
      const { pm, task, round, on } = await linked(db);
      await on();
      await updateTask(db, pm, task.id, { priority: "high" });
      expect((await round())[0]).toMatchObject({ method: "PATCH", as: 11 });
    }));

  test("a second round waits for the first", () =>
    rolledBack(async (db) => {
      const { erp } = await linked(db);
      await db.update(erpState).set({ busySince: new Date() });
      expect(await syncErp(db, erp)).toMatchObject({ busy: true, sent: 0 });
      await db.update(erpState).set({ busySince: new Date(Date.now() - 3_600_000) });
      expect((await syncErp(db, erp)).busy).toBeUndefined();
    }));
});
