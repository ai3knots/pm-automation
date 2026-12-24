import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "../src/db/client";
import {
  commentMentions,
  comments,
  erpLinks,
  erpState,
  notifications,
  projects,
  taskChecklists,
  tasks,
  timelineEntries,
} from "../src/db/schema";
import { decide } from "../src/lib/erp";
import { listAttachments } from "../src/server/attachments";
import type { ErpEvent, ErpSnapshot, ErpSource, ErpTask } from "../src/server/erp/client";
import { importProject } from "../src/server/erp/import";
import { syncErp } from "../src/server/erp/sync";
import { collectBookTriggers } from "../src/server/ai/harness/triggers";
import { updateTask } from "../src/server/tasks";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const at = "2026-12-20T10:00:00+00:00";
const soon = () => new Date(Date.now() + 60_000).toISOString();
const earlier = () => new Date(Date.now() - 60_000).toISOString();

/** An ERP holding one project with one card, already imported here. */
async function imported(db: Db) {
  const admin = await addStaff(db, "admin");
  const pm = await addStaff(db, "pm");
  const writer = await addStaff(db, "employee");
  const erpId = 100_000 + Math.floor(Math.random() * 1_000_000_000);
  const boss = { id: 11, name: "Pat Manager" };
  const worker = { id: 12, name: "Wren Writer" };

  const card: ErpTask = {
    id: erpId + 1,
    name: "Draft the book",
    description: "First draft",
    stage: { id: 1, name: "To Do" },
    priority: "medium",
    owner: worker,
    assignees: [worker],
    start_date: "2026-12-01",
    end_date: "2026-12-20",
    estimated_hours: 6,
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
      project_manager: boss,
      deleted_at: null,
      description: null,
      start_date: "2026-12-01",
      end_date: "2027-01-31",
      estimated_hours: null,
      tags: [],
      version: "p1",
      members: [boss, worker],
      milestones: [],
    },
    tasks: [card],
  };
  const log: ErpEvent[] = [];
  const asUser = (id: number, name: string, email: string) => ({ id, name, email, role: "Employee", is_active: true });
  const erp: ErpSource = {
    me: async () => ({ company: "Test Co", environment: "staging" }),
    users: async () => [asUser(boss.id, boss.name, pm.email), asUser(worker.id, worker.name, writer.email)],
    projects: async () => [snapshot.project],
    snapshot: async () => snapshot,
    contact: async () => ({ name: "Jane Doe", email: `${randomUUID()}@example.com`, phone: null }),
    file: async () => new TextEncoder().encode("hello"),
    changes: async (after = 0) => ({ events: log.filter((e) => e.id > after), next: log.at(-1)?.id ?? after, more: false }),
  };
  const { projectId } = await importProject(db, admin, erp, erpId);
  const [task] = await db.select().from(tasks).where(eq(tasks.projectId, projectId));
  // The first round reads everything and notes where the log stands.
  const first = await syncErp(db, erp);

  /** Something happened in the ERP. */
  const happened = (type: string, over: { at?: string; changes?: Record<string, unknown>; own?: boolean; onCard?: boolean } = {}) => {
    card.version = randomUUID();
    log.push({
      id: 101 + log.length,
      type,
      occurred_at: over.at ?? soon(),
      is_own: over.own ?? false,
      resource: { project_id: erpId, task_id: over.onCard === false ? null : card.id },
      changes: over.changes ?? null,
    });
  };
  const now = () => db.select().from(tasks).where(eq(tasks.id, task.id)).then((rows) => rows[0]);
  const history = () =>
    db
      .select({ summary: timelineEntries.summary })
      .from(timelineEntries)
      .where(and(eq(timelineEntries.projectId, projectId), eq(timelineEntries.recordedByType, "system")))
      .then((rows) => rows.map((r) => r.summary).join("\n"));
  const told = (staffId: string) => db.select().from(notifications).where(eq(notifications.recipientId, staffId));

  return { admin, pm, writer, erp, erpId, snapshot, card, projectId, task, first, happened, now, history, told };
}

describe("the most recent change wins, field by field", () => {
  const fields = ["stage", "priority", "dueDate"] as const;
  const early = new Date("2026-01-01");
  const late = new Date("2026-02-01");

  test("only what the ERP changed is looked at, and the later side wins", () => {
    const base = { stage: "todo", priority: "medium", dueDate: "2026-03-01" };
    expect(
      decide(fields, {
        theirs: { stage: "review", priority: "medium", dueDate: "2026-04-01" },
        base,
        ours: { stage: "todo", priority: "high", dueDate: "2026-05-01" },
        oursAt: (f) => (f === "dueDate" ? late : undefined),
        theirsAt: () => early,
      }),
    ).toEqual({ take: ["stage"], keep: ["dueDate"] });
  });

  test("the ERP saying nothing never clears what we cannot be without", () => {
    expect(
      decide(fields, {
        theirs: { stage: null, priority: null, dueDate: null },
        base: { stage: "todo", priority: "low", dueDate: "2026-03-01" },
        ours: { stage: "todo", priority: "low", dueDate: "2026-03-01" },
        oursAt: () => undefined,
        theirsAt: () => late,
      }),
    ).toEqual({ take: ["dueDate"], keep: [] });
  });
});

describe("following the ERP", () => {
  test("a round with nothing new changes nothing", () =>
    rolledBack(async (db) => {
      const { erp, first } = await imported(db);
      expect(first).toMatchObject({ projects: 1, changes: 0, errors: [] });
      expect(await syncErp(db, erp)).toMatchObject({ projects: 0, changes: 0 });
    }));

  test("a move and an edit there show here, once, with history", () =>
    rolledBack(async (db) => {
      const { erp, card, happened, now, history } = await imported(db);
      card.stage = { id: 2, name: "In Progress" };
      card.priority = "critical";
      happened("task.stage_changed");
      happened("task.updated", { changes: { priority: {} } });

      expect(await syncErp(db, erp)).toMatchObject({ projects: 1, errors: [] });
      expect(await now()).toMatchObject({ stage: "in_progress", priority: "urgent" });
      expect(await history()).toContain("stage changed from To Do to In Progress");
      expect((await syncErp(db, erp, { full: true })).changes).toBe(0);
    }));

  test("a later change there replaces ours, and whoever made ours is told", () =>
    rolledBack(async (db) => {
      const { admin, erp, card, task, happened, now, told } = await imported(db);
      await updateTask(db, admin, task.id, { priority: "low" });
      card.priority = "high";
      happened("task.updated", { changes: { priority: {} }, at: soon() });

      await syncErp(db, erp);
      expect((await now()).priority).toBe("high");
      expect((await told(admin.id)).map((n) => n.title).join()).toContain("priority was changed in the ERP");
    }));

  test("an earlier change there leaves ours, and says so", () =>
    rolledBack(async (db) => {
      const { admin, erp, card, task, happened, now, history } = await imported(db);
      await updateTask(db, admin, task.id, { priority: "low" });
      card.priority = "high";
      card.end_date = "2026-12-28";
      happened("task.updated", { changes: { priority: {}, end_date: {} }, at: earlier() });

      await syncErp(db, erp);
      // Ours for what we touched later, theirs for what we did not touch.
      expect(await now()).toMatchObject({ priority: "low", dueDate: "2026-12-28" });
      expect(await history()).toContain("Ours is kept");
    }));

  test("whatever is replaced or refused can still be read in the history", () =>
    rolledBack(async (db) => {
      const { erp, card, task, happened, now, history } = await imported(db);
      card.description = "Second draft";
      card.checklist = [{ ...card.checklist[0], name: "Chapter plan", updated_at: soon() }];
      happened("task.updated", { changes: { description: {} } });

      await syncErp(db, erp);
      expect((await now()).description).toBe("Second draft");
      const said = await history();
      expect(said).toContain("description rewritten. It was: First draft");
      expect(said).toContain(`"Outline" (not done) is now "Chapter plan" (not done)`);
      expect(task.description).toBe("First draft");
    }));

  test("client approval steps are never taken from the ERP", () =>
    rolledBack(async (db) => {
      const { pm, erp, card, task, happened, now, told } = await imported(db);
      await db.update(tasks).set({ clientType: "manuscript" }).where(eq(tasks.id, task.id));
      card.stage = { id: 3, name: "Completed" };
      happened("task.stage_changed");

      await syncErp(db, erp);
      expect((await now()).stage).toBe("todo");
      expect((await told(pm.id)).map((n) => n.title).join()).toContain("moved to Completed there. Not applied");
    }));

  test("comments arrive, mention people, are edited and taken down", () =>
    rolledBack(async (db) => {
      const { writer, erp, card, task, happened, told } = await imported(db);
      const comment = {
        id: card.id + 10,
        body_text: "@Wren Writer see this",
        mention_user_ids: [12],
        by: { id: 40, name: "Company Login" },
        version: "c1",
        created_at: at,
      };
      card.comments = [comment];
      happened("comment.created");
      await syncErp(db, erp);

      const said = () => db.select().from(comments).where(eq(comments.taskId, task.id));
      const [row] = await said();
      expect(row).toMatchObject({ authorType: "erp", externalAuthor: "Company Login" });
      expect(await db.select().from(commentMentions).where(eq(commentMentions.commentId, row.id))).toHaveLength(1);
      expect((await told(writer.id)).some((n) => n.kind === "mention")).toBe(true);

      card.comments = [{ ...comment, body_text: "changed", version: "c2" }];
      happened("comment.updated");
      await syncErp(db, erp);
      expect((await said())[0].editedAt).not.toBeNull();
      expect(await said()).toHaveLength(1);

      card.comments = [];
      happened("comment.deleted");
      await syncErp(db, erp);
      expect((await said())[0].deletedAt).not.toBeNull();
    }));

  test("the agent sees a comment that reached us after it last looked, and only once", () =>
    rolledBack(async (db) => {
      const { erp, card, projectId, happened } = await imported(db);
      const news = async (since: Date) =>
        (await collectBookTriggers(db, projectId, { since, now: new Date(Date.now() + 1000), env: {} })).newComments.map((c) => c.text);
      const looked = new Date();
      card.comments = [
        { id: card.id + 40, body_text: "The client called me", mention_user_ids: [], by: { id: 12, name: "Wren Writer" }, version: "c1", created_at: earlier() },
      ];
      happened("comment.created");
      await syncErp(db, erp);
      expect(await news(looked)).toEqual(["The client called me"]);

      const again = new Date(Date.now() + 1);
      card.comments = [{ ...card.comments[0], body_text: "The client called me today", version: "c2" }];
      happened("comment.updated");
      await syncErp(db, erp);
      expect(await news(again)).toEqual([]);
    }));

  test("a new card, a new file and a ticked checklist item arrive", () =>
    rolledBack(async (db) => {
      const { admin, erp, snapshot, card, task, projectId, happened } = await imported(db);
      card.checklist = [{ ...card.checklist[0], is_done: true, updated_at: soon() }];
      card.files = [
        { id: card.id + 20, name: "cover.docx", size_bytes: 5, uploaded_by: null, created_at: at, comment_id: null },
      ];
      snapshot.tasks.push({ ...card, id: card.id + 30, name: "Second card", version: "n1", checklist: [], files: [], comments: [] });
      happened("task.created");
      await syncErp(db, erp);

      expect(await db.select().from(tasks).where(eq(tasks.projectId, projectId))).toHaveLength(2);
      const [item] = await db.select().from(taskChecklists).where(eq(taskChecklists.taskId, task.id));
      expect(item.completedAt).not.toBeNull();
      expect((await listAttachments(db, admin, task.id)).map((f) => f.name)).toEqual(["cover.docx"]);
      expect((await syncErp(db, erp, { full: true })).changes).toBe(0);
    }));

  test("a card deleted there is kept here, and said once", () =>
    rolledBack(async (db) => {
      const { pm, erp, snapshot, happened, now, told } = await imported(db);
      snapshot.tasks = [];
      happened("task.deleted");
      await syncErp(db, erp);
      await syncErp(db, erp, { full: true });

      expect((await now()).archivedAt).toBeNull();
      expect((await told(pm.id)).filter((n) => n.title.includes("deleted there"))).toHaveLength(1);
    }));

  test("a project's status and dates follow", () =>
    rolledBack(async (db) => {
      const { erp, snapshot, projectId, happened } = await imported(db);
      snapshot.project.status = "on_hold";
      happened("project.updated", { changes: { status: {} }, onCard: false });
      await syncErp(db, erp);
      const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
      expect(project.state).toBe("on_hold");
    }));

  test("our own writes are not read back, and the log position moves on", () =>
    rolledBack(async (db) => {
      const { erp, happened } = await imported(db);
      happened("task.updated", { own: true });
      expect(await syncErp(db, erp)).toMatchObject({ projects: 0 });
      expect((await db.select().from(erpState))[0].cursor).toBe(101);
    }));

  test("a link made before we remembered what the ERP held still catches up", () =>
    rolledBack(async (db) => {
      const { admin, erp, card, task, happened, now } = await imported(db);
      await db.update(erpLinks).set({ synced: null }).where(eq(erpLinks.localId, task.id));
      await updateTask(db, admin, task.id, { dueDate: "2026-12-30" });
      card.stage = { id: 2, name: "In Progress" };
      happened("task.stage_changed");

      await syncErp(db, erp);
      expect(await now()).toMatchObject({ stage: "in_progress", dueDate: "2026-12-30" });
    }));

  test("after a failure the log is read again from the same place", () =>
    rolledBack(async (db) => {
      const { erp, card, happened, now } = await imported(db);
      const working = erp.snapshot;
      card.priority = "low";
      happened("task.updated", { changes: { priority: {} } });
      erp.snapshot = async () => {
        throw new Error("ERP is down");
      };
      expect((await syncErp(db, erp)).errors[0]).toContain("ERP is down");
      expect((await db.select().from(erpState))[0]).toMatchObject({ cursor: 100, error: expect.stringContaining("down") });

      erp.snapshot = working;
      await syncErp(db, erp);
      expect((await now()).priority).toBe("low");
    }));
});
