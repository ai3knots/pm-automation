// Everyone gets the same pages. What fills them depends on who is looking.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { clientFiles } from "../src/db/schema";
import { loadActorById } from "../src/server/access";
import { listBoardProjects } from "../src/server/boards";
import { raiseConcern } from "../src/server/health";
import { createLead } from "../src/server/leads";
import { requireOpenProject } from "../src/server/project-access";
import { listProjectFiles } from "../src/server/project-files";
import { getProjectTeam } from "../src/server/project-members";
import { createProject } from "../src/server/projects";
import { createTask } from "../src/server/tasks";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

/** Two books of one client. The worker has a card on the first only. */
async function twoBooks(db: Db) {
  const pm = await addStaff(db, "project_manager_sales");
  const head = await addStaff(db, "writing_head");
  const worker = await addStaff(db, "employee", { reportsToId: head.id });
  const client = await createLead(db, pm, { name: "PLANTED client", email: "planted@example.com", paid: true });
  const mine = await createProject(db, pm, {
    clientId: client.id,
    bookTitle: "Their Book",
    pmId: pm.id,
    budgetCents: 98765400,
    platforms: "PLANTED platforms",
  });
  const other = await createProject(db, pm, { clientId: client.id, bookTitle: "Another Book", pmId: pm.id });
  await addClientWork(db, pm, mine.id, { type: "cover", dueDate: "2020-01-01", clientNextStep: "PLANTED step" });
  await raiseConcern(db, pm, mine.id, { summary: "PLANTED concern", severity: "major" });
  await createTask(db, pm, mine.id, { title: "Edit", estimatedHours: 2, priority: "medium", ownerId: worker.id });
  return { pm, head, worker, client, mine, other };
}

describe("The projects list", () => {
  it("gives the team its own projects, with nothing private", () =>
    rolledBack(async (db) => {
      const { worker, head, mine } = await twoBooks(db);
      for (const person of [worker, head]) {
        const rows = await listBoardProjects(db, person);
        expect(rows.map((r) => r.project.id)).toEqual([mine.id]);
        expect(rows[0].health).toBeNull();
        expect(JSON.stringify(rows)).not.toMatch(/PLANTED|planted@|98765400|clientName|budget/i);
      }
    }));

  it("gives a PM the whole record of their own projects only", () =>
    rolledBack(async (db) => {
      const { pm, mine, other } = await twoBooks(db);
      const rows = await listBoardProjects(db, pm);
      expect(rows.map((r) => r.project.id).sort()).toEqual([mine.id, other.id].sort());
      expect(rows.every((r) => r.health)).toBe(true);
      expect(JSON.stringify(rows)).toContain("PLANTED client");
      expect(await listBoardProjects(db, await addStaff(db, "project_manager_sales"))).toEqual([]);
    }));
});

describe("Opening a project", () => {
  it("is refused to someone who is not on it", () =>
    rolledBack(async (db) => {
      const { worker, mine, other } = await twoBooks(db);
      const actor = (await loadActorById(db, worker.id))!;
      await expect(requireOpenProject(db, actor, mine.id)).resolves.toBeUndefined();
      await expect(requireOpenProject(db, actor, other.id)).rejects.toMatchObject({ status: 404 });
    }));

  it("lets a seller open only the deals that are theirs", () =>
    rolledBack(async (db) => {
      const { mine } = await twoBooks(db);
      const seller = await addStaff(db, "front_seller");
      const actor = (await loadActorById(db, seller.id))!;
      const client = await createLead(db, await addStaff(db, "admin"), {
        name: "Own client",
        ownerId: seller.id,
        paid: true,
      });
      const own = await createProject(db, await addStaff(db, "admin"), {
        clientId: client.id,
        bookTitle: "Sold Book",
      });
      await expect(requireOpenProject(db, actor, own.id)).resolves.toBeUndefined();
      await expect(requireOpenProject(db, actor, mine.id)).rejects.toMatchObject({ status: 404 });
    }));
});

describe("Inside a project", () => {
  it("offers people to add only to someone who may change the team", () =>
    rolledBack(async (db) => {
      const { pm, worker, mine } = await twoBooks(db);
      expect(await getProjectTeam(db, worker, mine.id)).toMatchObject({ canManage: false, staff: [] });
      const team = await getProjectTeam(db, pm, mine.id);
      expect(team.canManage).toBe(true);
      expect(team.staff.map((s) => s.id)).toContain(worker.id);
    }));

  it("keeps the client's own files with account management", () =>
    rolledBack(async (db) => {
      const { pm, worker, client, mine } = await twoBooks(db);
      await db.insert(clientFiles).values({
        clientId: client.id,
        projectId: mine.id,
        source: "email",
        sourceRef: "x1",
        storageName: "x1",
        name: "contract.pdf",
        contentType: "application/pdf",
        receivedAt: new Date(),
      });
      expect((await listProjectFiles(db, pm, mine.id)).map((f) => f.name)).toEqual(["contract.pdf"]);
      expect(await listProjectFiles(db, worker, mine.id)).toEqual([]);
    }));
});
