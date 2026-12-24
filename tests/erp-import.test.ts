import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";

import type { Db } from "../src/db/client";
import { aiHandsOff, clients, comments, erpLinks, projects, taskChecklists, tasks } from "../src/db/schema";
import { commentFromText, priorityFromErp, stageFromErp, stateFromErp, textFromErp } from "../src/lib/erp";
import { listAttachments, openAttachment } from "../src/server/attachments";
import { listComments } from "../src/server/comments";
import { erpFromEnv, type ErpSnapshot, type ErpSource, type ErpTask } from "../src/server/erp/client";
import { erpOverview, importProject, previewImport } from "../src/server/erp/import";
import { getProject } from "../src/server/projects";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const at = "2026-12-20T10:00:00+00:00";

function card(id: number, over: Partial<ErpTask> = {}): ErpTask {
  return {
    id,
    name: `Card ${id}`,
    description: "None",
    stage: { id: 1, name: "In Progress" },
    priority: "critical",
    owner: null,
    assignees: [],
    start_date: null,
    end_date: null,
    estimated_hours: 0,
    version: `v${id}`,
    created_at: at,
    deleted_at: null,
    checklist: [],
    files: [],
    comments: [],
    ...over,
  };
}

/** An ERP with one project, whose numbers are random so that tests do not collide. */
async function setUp(db: Db, change: (snapshot: ErpSnapshot) => void = () => {}) {
  const admin = await addStaff(db, "admin");
  const pm = await addStaff(db, "pm");
  const writer = await addStaff(db, "employee");
  const base = 100_000 + Math.floor(Math.random() * 1_000_000_000);
  const boss = { id: 11, name: "Pat Manager" };
  const worker = { id: 12, name: "Wren Writer" };
  const company = { id: 40, name: "Company Login" };
  const clientEmail = `${randomUUID()}@example.com`;

  const file = (id: number, name: string, by: typeof company, commentId: number | null) => ({
    id,
    name,
    size_bytes: 5,
    uploaded_by: by,
    created_at: at,
    comment_id: commentId,
  });
  const snapshot: ErpSnapshot = {
    as_of_event_id: 1,
    project: {
      id: base,
      name: "Jane Doe - P1",
      status: "in_progress",
      url: "https://erp.example/projects/1",
      project_manager: boss,
      deleted_at: null,
      description: "A first book",
      start_date: "2026-12-01",
      end_date: "2027-01-31",
      estimated_hours: null,
      tags: ["ebook"],
      version: "p1",
      members: [boss, worker, company],
      milestones: [],
    },
    tasks: [
      card(base + 1, {
        owner: worker,
        estimated_hours: 6,
        checklist: [{ id: base + 2, name: "Outline", is_done: true }],
        comments: [
          {
            id: base + 3,
            body_text: "@Wren Writer please look",
            mention_user_ids: [worker.id],
            by: company,
            version: "c1",
            created_at: at,
          },
          // How the portal records a file attached on its own.
          { id: base + 4, body_text: "", mention_user_ids: [], by: worker, version: "c2", created_at: at },
          { id: base + 5, body_text: "Done", mention_user_ids: [], by: worker, version: "c3", created_at: at },
        ],
        files: [file(base + 6, "draft.docx", company, base + 4), file(base + 7, "page.svg", company, null)],
      }),
      card(base + 8, { stage: { id: 2, name: "Uncategorized" }, priority: null }),
      card(base + 9, { deleted_at: at }),
    ],
  };
  change(snapshot);

  const asUser = (id: number, name: string, email: string) => ({ id, name, email, role: "Employee", is_active: true });
  const erp: ErpSource = {
    me: async () => ({ company: "Test Co", environment: "staging" }),
    users: async () => [asUser(boss.id, boss.name, pm.email.toUpperCase()), asUser(worker.id, worker.name, writer.email)],
    projects: async () => [snapshot.project],
    snapshot: async () => snapshot,
    contact: async () => ({ name: "Jane Doe", email: clientEmail, phone: "+1 555 0100" }),
    file: vi.fn(async () => new TextEncoder().encode("hello")),
    changes: async () => ({ events: [], next: 1, more: false }),
  };
  return { admin, pm, writer, erp, snapshot, clientEmail, erpId: base };
}

const projectsNamed = (db: Db, id: string) => db.select().from(projects).where(eq(projects.id, id));

describe("reading what the ERP holds", () => {
  test("stages, priorities, statuses and empty text", () => {
    expect(stageFromErp("QA / Review")).toBe("review");
    expect(stageFromErp("Uncategorized")).toBe("todo");
    expect(stageFromErp(undefined)).toBe("todo");
    expect(priorityFromErp("critical")).toBe("urgent");
    expect(priorityFromErp(null)).toBe("medium");
    expect(stateFromErp("canceled")).toBe("cancelled");
    expect(stateFromErp("in_progress")).toBe("active");
    expect(textFromErp("None")).toBeNull();
  });

  test("a mention of someone who works here becomes a mention, longest name first", () => {
    const id = randomUUID();
    const doc = commentFromText("@Ali Khan and @Ali\n\nsecond", [
      { erpName: "Ali", staffId: randomUUID(), name: "Ali B" },
      { erpName: "Ali Khan", staffId: id, name: "Ali K" },
    ]);
    expect(doc.content).toHaveLength(2);
    expect(doc.content[0]).toMatchObject({
      content: [{ type: "mention", attrs: { id, label: "Ali K" } }, { text: " and " }, { type: "mention" }],
    });
  });
});

describe("importing a project", () => {
  test("the preview says what will come and what will not, and writes nothing", () =>
    rolledBack(async (db) => {
      const { admin, erp, erpId, clientEmail } = await setUp(db);
      const preview = await previewImport(db, admin, erp, erpId);

      expect(preview.client).toMatchObject({ kind: "new", email: clientEmail });
      expect(preview.manager).not.toBeNull();
      expect(preview.cards.map((c) => c.stage)).toEqual(["in_progress", "todo"]);
      expect(preview).toMatchObject({ comments: 2, files: 1, projectId: null });
      expect(preview.notes.join(" ")).toContain("page.svg");
      expect(await db.select().from(clients).where(eq(clients.email, clientEmail))).toHaveLength(0);
      expect(erp.file).not.toHaveBeenCalled();
    }));

  test("the project arrives with its client, team, cards, comments and files", () =>
    rolledBack(async (db) => {
      const { admin, pm, writer, erp, erpId, clientEmail } = await setUp(db);
      const result = await importProject(db, admin, erp, erpId);
      expect(result).toMatchObject({ cards: 2, comments: 2, files: 1 });

      const [project] = await projectsNamed(db, result.projectId);
      expect(project).toMatchObject({ bookTitle: "Jane Doe - P1", state: "active", pmId: pm.id });
      const [client] = await db.select().from(clients).where(eq(clients.id, project.clientId));
      expect(client).toMatchObject({ email: clientEmail, status: "closed" });
      expect(await db.select().from(aiHandsOff).where(eq(aiHandsOff.projectId, project.id))).toHaveLength(1);
      await expect(getProject(db, project.id, admin)).resolves.toMatchObject({ id: project.id });

      const cards = (await db.select().from(tasks).where(eq(tasks.projectId, project.id))).sort((a, b) => (a.position! < b.position! ? -1 : 1));
      expect(cards.map((c) => [c.stage, c.priority, c.assigneeId, c.estimatedHours, c.clientType])).toEqual([
        ["in_progress", "urgent", writer.id, 6, null],
        ["todo", "medium", pm.id, 1, null],
      ]);
      expect(cards[0].description).toBeNull();
      const items = await db.select().from(taskChecklists).where(eq(taskChecklists.taskId, cards[0].id));
      expect(items).toMatchObject([{ title: "Outline", completedById: admin.id }]);

      const said = await listComments(db, admin, cards[0].id);
      expect(said.map((c) => [c.authorType, c.authorName])).toEqual(
        expect.arrayContaining([
          ["erp", "Company Login"],
          ["staff", writer.name],
        ]),
      );
      const mentioning = said.find((c) => c.authorType === "erp")!;
      expect(mentioning.body.content[0]).toMatchObject({ content: [{ type: "mention", attrs: { id: writer.id } }, {}] });
      expect(mentioning.canEdit).toBe(false);

      const [file] = await listAttachments(db, admin, cards[0].id);
      expect(file).toMatchObject({ name: "draft.docx", uploadedBy: "Company Login", commentId: null });
      await expect(openAttachment(db, admin, file.id)).resolves.toBeTruthy();
    }));

  test("the same project cannot be imported twice, and the list shows where it went", () =>
    rolledBack(async (db) => {
      const { admin, erp, erpId } = await setUp(db);
      const { projectId } = await importProject(db, admin, erp, erpId);
      await expect(importProject(db, admin, erp, erpId)).rejects.toThrow("already been imported");

      const overview = await erpOverview(db, erp);
      expect(overview).toMatchObject({ configured: true, projects: [{ erpId, projectId }] });
    }));

  test("a client already here is used, and marked closed", () =>
    rolledBack(async (db) => {
      const { admin, erp, erpId, clientEmail } = await setUp(db);
      const [lead] = await db.insert(clients).values({ name: "Jane D", email: clientEmail.toUpperCase() }).returning();
      expect((await previewImport(db, admin, erp, erpId)).client).toMatchObject({ kind: "existing", willClose: true });

      const { projectId } = await importProject(db, admin, erp, erpId);
      expect((await projectsNamed(db, projectId))[0].clientId).toBe(lead.id);
      expect((await db.select().from(clients).where(eq(clients.id, lead.id)))[0].status).toBe("closed");
    }));

  test("with no client in the ERP, a person has to choose one", () =>
    rolledBack(async (db) => {
      const { admin, erp, erpId } = await setUp(db);
      erp.contact = async () => null;
      expect((await previewImport(db, admin, erp, erpId)).client.kind).toBe("missing");
      await expect(importProject(db, admin, erp, erpId)).rejects.toThrow("no client");

      const { projectId } = await importProject(db, admin, erp, erpId, { clientName: "Chosen Person" });
      const [project] = await projectsNamed(db, projectId);
      const [client] = await db.select().from(clients).where(eq(clients.id, project.clientId));
      expect(client.name).toBe("Chosen Person");
    }));

  test("if a file cannot be fetched, nothing is brought in", () =>
    rolledBack(async (db) => {
      const { admin, erp, erpId } = await setUp(db);
      erp.file = async () => {
        throw new Error("network down");
      };
      await expect(importProject(db, admin, erp, erpId)).rejects.toThrow("network down");
      expect(await db.select().from(erpLinks).where(and(eq(erpLinks.kind, "project"), eq(erpLinks.erpId, erpId)))).toHaveLength(0);
    }));

  test("an author with no account is kept on the comment itself", () =>
    rolledBack(async (db) => {
      const { admin, erp, erpId } = await setUp(db);
      await importProject(db, admin, erp, erpId);
      const [row] = await db.select().from(comments).where(eq(comments.externalAuthor, "Company Login"));
      expect(row).toMatchObject({ authorType: "erp", authorId: null });
    }));
});

describe("the connection", () => {
  test("is off unless both settings are there, and never uses plain HTTP", () => {
    expect(erpFromEnv({})).toBeNull();
    expect(erpFromEnv({ ERP_API_URL: "https://erp.example/api/v1" })).toBeNull();
    expect(() => erpFromEnv({ ERP_API_URL: "http://erp.example", ERP_API_KEY: "k" })).toThrow("https");
  });

  test("only ever reads, and says plainly when the key is refused", async () => {
    const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      return new Response("{}", { status: 403 });
    });
    const erp = erpFromEnv({ ERP_API_URL: "https://erp.example/api/v1/", ERP_API_KEY: "k" }, send as typeof fetch)!;
    await expect(erp.me()).rejects.toThrow("refused our key");
    expect(send.mock.calls[0][0]).toBe("https://erp.example/api/v1/me");
  });
});
