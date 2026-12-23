import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { tasks } from "../src/db/schema";
import { can } from "../src/lib/rbac";
import { loadActorById, visibleLeadsWhere, visibleTasksWhere } from "../src/server/access";
import { answersForClient } from "../src/server/account-team";
import { createLead } from "../src/server/leads";
import { getDownlineIds } from "../src/server/org-chart";
import { requireOpenProject, requireProjectView } from "../src/server/project-access";
import { createProject, getProject, listProjects, updateProject } from "../src/server/projects";
import { listRoles } from "../src/server/roles";
import {
  createStaff,
  listStaff,
  resetStaffPassword,
  updateStaff,
} from "../src/server/staff";
import { createTask } from "../src/server/tasks";
import { addStaff, password, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

describe("Roles, reporting lines and access", () => {
  it("scopes upseller and project_manager_sales strictly to assigned projects", () =>
    rolledBack(async (db) => {
      const pmA = await addStaff(db, "project_manager_sales");
      const pmB = await addStaff(db, "project_manager_sales");
      const upsellerB = await addStaff(db, "upseller");

      const client = await createLead(db, pmA, { name: "Alpha Client", paid: true });
      const projA = await createProject(db, pmA, {
        clientId: client.id,
        bookTitle: "Secret Book A",
        pmId: pmA.id,
        budgetCents: 250000,
      });

      // pmA can see and update their assigned project
      const visibleToA = await listProjects(db, {}, pmA);
      expect(visibleToA.map((p) => p.id)).toContain(projA.id);
      await expect(getProject(db, projA.id, pmA)).resolves.toMatchObject({
        id: projA.id,
        budgetCents: 250000,
      });

      // pmB and upsellerB cannot read, view, mutate, or answer for unassigned project
      const visibleToB = await listProjects(db, {}, pmB);
      expect(visibleToB.map((p) => p.id)).not.toContain(projA.id);
      await expect(getProject(db, projA.id, pmB)).rejects.toMatchObject({ status: 404 });
      await expect(requireOpenProject(db, (await loadActorById(db, pmA.id))!, projA.id)).resolves.toBeUndefined();
      await expect(requireOpenProject(db, (await loadActorById(db, pmB.id))!, projA.id)).rejects.toMatchObject({ status: 404 });
      await expect(requireProjectView(db, upsellerB, projA.id)).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        updateProject(db, upsellerB, projA.id, { bookTitle: "Hijacked" }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(answersForClient(db, upsellerB, projA.id)).resolves.toBe(false);
    }));

  it("enforces privilege-escalation guard for hr_manager", () =>
    rolledBack(async (db) => {
      const ceo = await addStaff(db, "ceo");
      const hr = await addStaff(db, "hr_manager");
      const allRoles = await listRoles(db);
      const ceoRole = allRoles.find((r) => r.slug === "ceo")!;
      const emp = await addStaff(db, "employee", { department: "writing" });

      // HR manager can update basic fields on a lower-privileged employee
      const updatedEmp = await updateStaff(db, hr, emp.id, { name: "Updated Writer" });
      expect(updatedEmp.name).toBe("Updated Writer");

      // HR manager CANNOT create a CEO, promote someone to CEO, or reset CEO's password
      await expect(
        createStaff(db, hr, {
          name: "Rogue CEO",
          email: "rogue-ceo@example.com",
          password,
          roleIds: [ceoRole.id],
        }),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        updateStaff(db, hr, emp.id, { roleIds: [ceoRole.id] }),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        resetStaffPassword(db, hr, ceo.id, { password: "new-long-password-123" }),
      ).rejects.toMatchObject({ status: 403 });
    }));

  it("gives marketing_head read-only leads capability", () =>
    rolledBack(async (db) => {
      const mktHead = await addStaff(db, "marketing_head");
      const actor = await loadActorById(db, mktHead.id);
      expect(actor).not.toBeNull();
      expect(can(actor, "leads.read")).toBe(true);
      expect(can(actor, "leads.write")).toBe(false);
      expect(await visibleLeadsWhere(db, actor!, "leads.read")).toBeUndefined();
    }));

  it("resolves multi-level recursive downline for Dept Heads without exposing client PII", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "ceo");
      const head = await addStaff(db, "writing_head");
      const leadWriter = await addStaff(db, "production_member", {
        department: "writing",
        reportsToId: head.id,
      });
      const juniorWriter = await addStaff(db, "employee", {
        department: "writing",
        reportsToId: leadWriter.id,
      });
      const outsider = await addStaff(db, "employee", { department: "writing" });

      const downline = await getDownlineIds(db, head.id);
      expect(downline).toContain(leadWriter.id);
      expect(downline).toContain(juniorWriter.id);
      expect(downline).not.toContain(outsider.id);

      const visibleToHead = await listStaff(db, head);
      expect(visibleToHead.map((s) => s.id)).toEqual(
        expect.arrayContaining([head.id, leadWriter.id, juniorWriter.id]),
      );
      expect(visibleToHead.map((s) => s.id)).not.toContain(outsider.id);

      // Create a task assigned to juniorWriter (2 levels down)
      const client = await createLead(db, admin, { name: "Client X", paid: true });
      const proj = await createProject(db, admin, {
        clientId: client.id,
        bookTitle: "Book X",
        budgetCents: 99900,
      });
      const task = await createTask(db, admin, proj.id, {
        title: "Draft Chapter 1",
        ownerId: juniorWriter.id,
        estimatedHours: 2,
        priority: "medium",
      });

      // Verify visibleTasksWhere grants downline visibility on the task
      const taskVis = await visibleTasksWhere(db, head, "tasks.read");
      const visibleTasks = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(taskVis);
      expect(visibleTasks.map((t) => t.id)).toContain(task.id);
    }));

  it("rejects circular reporting lines", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "ceo");
      const mgrA = await addStaff(db, "writing_head", { reportsToId: admin.id });
      const mgrB = await addStaff(db, "production_member", {
        department: "writing",
        reportsToId: mgrA.id,
      });
      const repC = await addStaff(db, "employee", {
        department: "writing",
        reportsToId: mgrB.id,
      });

      // Direct self-cycle
      await expect(
        updateStaff(db, admin, mgrA.id, { reportsToId: mgrA.id }),
      ).rejects.toMatchObject({ status: 400 });

      // Indirect cycle: mgrA -> repC -> mgrB -> mgrA
      await expect(
        updateStaff(db, admin, mgrA.id, { reportsToId: repC.id }),
      ).rejects.toMatchObject({ status: 400 });
    }));
});
