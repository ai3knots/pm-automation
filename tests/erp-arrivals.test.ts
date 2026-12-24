import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";

import type { Db } from "../src/db/client";
import { aiHandsOff, clients, erpLinks, handoffs, notifications, projects, timelineEntries } from "../src/db/schema";
import type { ErpContact, ErpEvent, ErpSnapshot, ErpSource } from "../src/server/erp/client";
import { setNewProjects, syncErp } from "../src/server/erp/sync";
import type { FormQuestion, FormReply } from "../src/server/forms/google";
import { listHeldHandoffs, takeHandoff, takeWaitingHandoffs } from "../src/server/forms/handoff";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const at = "2026-12-20T10:00:00+00:00";

/** An ERP we can add projects to. */
async function erpWith(db: Db) {
  const admin = await addStaff(db, "admin");
  const pm = await addStaff(db, "pm");
  const base = 100_000 + Math.floor(Math.random() * 1_000_000_000);
  const snapshots = new Map<number, ErpSnapshot>();
  const contacts = new Map<number, ErpContact>();
  const log: ErpEvent[] = [];
  const boss = { id: 11, name: "Pat Manager" };
  let next = base;

  const erp: ErpSource = {
    me: async () => ({ company: "Test Co", environment: "staging" }),
    users: async () => [{ id: boss.id, name: boss.name, email: pm.email, role: "Employee", is_active: true }],
    projects: async () => [...snapshots.values()].map((s) => s.project),
    snapshot: async (id) => snapshots.get(id)!,
    contact: async (id) => contacts.get(id) ?? null,
    file: async () => new Uint8Array(),
    changes: async (after) => ({
      events: after === undefined ? [] : log.filter((e) => e.id > after),
      next: log.at(-1)?.id ?? 100,
      more: false,
    }),
  };

  /** A sale is assigned to a manager in the ERP, which makes its project. */
  const sold = (email: string, { name = "Jane Doe", client = true } = {}) => {
    const id = ++next;
    snapshots.set(id, {
      as_of_event_id: 100,
      project: {
        id,
        name: `${name} - P1`,
        status: "in_progress",
        url: null,
        project_manager: boss,
        deleted_at: null,
        description: null,
        start_date: "2026-12-01",
        end_date: "2027-12-01",
        estimated_hours: null,
        tags: [],
        version: "p1",
        members: [boss],
        milestones: [],
      },
      tasks: [],
    });
    contacts.set(id, client ? { name, email, phone: null } : { name: null, email: null, phone: null });
    log.push({ id: 101 + log.length, type: "project.created", occurred_at: at, is_own: false, resource: { project_id: id, task_id: null }, changes: null });
    return id;
  };

  const here = (erpId: number) =>
    db
      .select({ project: projects })
      .from(erpLinks)
      .innerJoin(projects, eq(projects.id, erpLinks.projectId))
      .where(eq(erpLinks.erpId, erpId))
      .then((rows) => rows.find((r) => r.project)?.project);

  return { admin, pm, erp, sold, contacts, here };
}

function handoffForm(sender: string, email: string, book = "Salt Road Home") {
  const answers: Record<string, string | string[]> = {
    "Client Name": "Jane Doe",
    "Client Email": email,
    "Book Title": book,
    Genre: "Memoir",
    "Package Purchased": ["Nationwide Publishing Plan"],
    "Manuscript Status": "Previously edited",
    "Cover Form": "Sent to the client",
    "Editing and Proofreading Form": "Not sent",
    "Formatting and Publishing Form": "Not sent",
    "Illustration Form": "Not sent",
    "How Firm Is the Date": "No deadline",
    "Deliverables Promised": "None",
    "Revision Terms": "As in the plan",
    "Payment Status": "Paid in full",
    "Risk Flags": ["None"],
  };
  const questions: FormQuestion[] = [];
  const reply: FormReply = { id: randomUUID(), submittedAt: new Date(), email: sender, answers: {} };
  Object.entries(answers).forEach(([title, value], index) => {
    questions.push({ id: String(index), title, page: "" });
    reply.answers[String(index)] = [value].flat();
  });
  return { questions, reply };
}

const address = () => `jane.${randomUUID()}@example.com`;
const offFor = (db: Db, projectId: string) => db.select().from(aiHandsOff).where(eq(aiHandsOff.projectId, projectId));

describe("new ERP projects", () => {
  test("nothing arrives until it is switched on, and then only what is made after", () =>
    rolledBack(async (db) => {
      const { admin, pm, erp, sold, here } = await erpWith(db);
      const before = sold(address());
      expect(await syncErp(db, erp, { full: true })).toMatchObject({ projects: 0, changes: 0 });

      await setNewProjects(db, admin, erp, true);
      const after = sold(address(), { name: "Sam Poe" });
      expect(await syncErp(db, erp)).toMatchObject({ projects: 1, changes: 1, errors: [] });

      expect(await here(before)).toBeUndefined();
      const project = (await here(after))!;
      expect(project).toMatchObject({ bookTitle: "Sam Poe - P1", pmId: pm.id });
      expect(await offFor(db, project.id)).toHaveLength(1);
      const told = await db.select().from(notifications).where(eq(notifications.recipientId, pm.id));
      expect(told.map((n) => n.title).join()).toContain("waits for the sales handoff");
      const [entry] = await db.select().from(timelineEntries).where(eq(timelineEntries.projectId, project.id));
      expect(entry.recordedByType).toBe("system");
      // Once here, it is followed like any other, and never brought in twice.
      expect(await syncErp(db, erp, { full: true })).toMatchObject({ changes: 0, errors: [] });

      await setNewProjects(db, admin, erp, false);
      const later = sold(address());
      await syncErp(db, erp, { full: true });
      expect(await here(later)).toBeUndefined();
    }));

  test("one with no client waits until the ERP has one", () =>
    rolledBack(async (db) => {
      const { admin, erp, sold, contacts, here } = await erpWith(db);
      await setNewProjects(db, admin, erp, true);
      const id = sold(address(), { client: false });
      expect(await syncErp(db, erp)).toMatchObject({ changes: 0, errors: [] });
      expect(await here(id)).toBeUndefined();

      contacts.set(id, { name: "Jane Doe", email: address(), phone: null });
      await syncErp(db, erp, { full: true });
      expect(await here(id)).toBeDefined();
    }));
});

describe("the sales handoff, where projects start in the ERP", () => {
  test("goes onto the ERP's project, makes no second one, and hands it to the AI", () =>
    rolledBack(async (db) => {
      const { admin, erp, sold, here } = await erpWith(db);
      const seller = await addStaff(db, "front_sale_head");
      await setNewProjects(db, admin, erp, true);
      const email = address();
      const id = sold(email);
      await syncErp(db, erp);
      const before = (await here(id))!;

      const { questions, reply } = handoffForm(seller.email, email);
      const result = await takeHandoff(db, questions, reply, { senderVerified: true, env: {} });
      expect(result).toMatchObject({ state: "created", projectId: before.id });
      expect((await here(id))!).toMatchObject({ bookTitle: "Salt Road Home", genre: "Memoir", pmId: before.pmId });
      expect(await db.select().from(projects).where(eq(projects.clientId, before.clientId))).toHaveLength(1);
      const [handoff] = await db.select().from(handoffs).where(eq(handoffs.projectId, before.id));
      expect(handoff.status).toBe("confirmed");
      expect(await offFor(db, before.id)).toHaveLength(0);
    }));

  test("sent before the project exists, it waits and is taken in once it does", () =>
    rolledBack(async (db) => {
      const { admin, erp, sold, here } = await erpWith(db);
      const seller = await addStaff(db, "front_sale_head");
      await setNewProjects(db, admin, erp, true);
      const email = address();

      const { questions, reply } = handoffForm(seller.email, email);
      expect(await takeHandoff(db, questions, reply, { senderVerified: true, env: {} })).toMatchObject({ state: "held" });
      // No client and no project of our own in the meantime.
      expect(await db.select().from(clients).where(eq(clients.email, email))).toHaveLength(0);
      expect(await takeWaitingHandoffs(db, { env: {} })).toHaveLength(0);

      const id = sold(email);
      await syncErp(db, erp);
      expect(await takeWaitingHandoffs(db, { env: {} })).toMatchObject([{ state: "created" }]);
      expect((await here(id))!.bookTitle).toBe("Salt Road Home");
      expect((await listHeldHandoffs(db)).filter((h) => h.submittedBy === seller.email)).toHaveLength(0);
    }));

  test("a hands-off somebody set since it arrived is left on", () =>
    rolledBack(async (db) => {
      const { admin, erp, sold, here } = await erpWith(db);
      const seller = await addStaff(db, "front_sale_head");
      await setNewProjects(db, admin, erp, true);
      const email = address();
      const id = sold(email);
      await syncErp(db, erp);
      const project = (await here(id))!;
      await db.update(aiHandsOff).set({ setAt: new Date("2030-01-01") }).where(eq(aiHandsOff.projectId, project.id));

      const { questions, reply } = handoffForm(seller.email, email);
      await takeHandoff(db, questions, reply, { senderVerified: true, env: {} });
      expect(await offFor(db, project.id)).toHaveLength(1);
    }));
});
