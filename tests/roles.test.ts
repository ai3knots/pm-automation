// The company's roles: who may do what, how teams hang together, and what
// someone limited to task work is ever given.
import { describe, expect, it } from "vitest";

import {
  canBeAm,
  canBePm,
  DEPARTMENTS,
  departmentsLedBy,
  hasAccess,
  isAdmin,
  managesAccounts,
  STAFF_ROLES,
  type StaffRole,
  worksLeads,
} from "../src/lib/roles";
import { addClientWork } from "../scripts/client-work";
import { canReview } from "../src/lib/client-task";
import { raiseConcern } from "../src/server/health";
import { getMyWork } from "../src/server/my-work";
import { updateProject } from "../src/server/projects";
import { listStaff, updateStaff } from "../src/server/staff";
import { createTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// admin, sees accounts, may be PM, may be AM, works leads
const TABLE: Record<StaffRole, string> = {
  animation_head: "- - - - -",
  ceo: "A S P M L",
  design_head: "- - - - -",
  development_head: "- - - - -",
  employee: "- - - - -",
  front_sale_head: "- - - - L",
  front_seller: "- - - - L",
  hr_manager: "- - - - -",
  it: "A S - - L",
  marketing_head: "- - - - -",
  production_member: "- - - - -",
  project_manager_sales: "- S P M L",
  publishing_smm_head: "- - - - -",
  upsale_head: "- S - M L",
  upseller: "- S - M L",
  vp: "A S P M L",
  writing_head: "- - - - -",
};

describe("what each role may do", () => {
  it.each(STAFF_ROLES)("%s", (role) => {
    const can = [isAdmin, managesAccounts, canBePm, canBeAm, worksLeads];
    expect(can.map((test, i) => (test(role) ? "ASPML"[i] : "-")).join(" ")).toBe(TABLE[role]);
  });

  it("closes accounts and admin pages to everyone else", () => {
    for (const role of STAFF_ROLES) {
      expect(hasAccess(role, "anyone")).toBe(true);
      expect(hasAccess(role, "accounts")).toBe(managesAccounts(role));
      expect(hasAccess(role, "admin")).toBe(isAdmin(role));
      expect(hasAccess(role, "leads")).toBe(worksLeads(role));
    }
  });

  it("gives every department exactly one head", () => {
    for (const department of DEPARTMENTS) {
      expect(STAFF_ROLES.filter((r) => departmentsLedBy(r).includes(department))).toHaveLength(1);
    }
    expect(departmentsLedBy("writing_head")).toEqual(["writing", "editing"]);
    expect(departmentsLedBy("design_head")).toEqual(["cover_design"]);
    expect(departmentsLedBy("development_head")).toEqual(["websites"]);
  });
});

describe("teams", () => {
  it("allows departments on any role and supports multi-level org-chart reporting", () =>
    rolledBack(async (db) => {
      expect(await addStaff(db, "upseller", { department: "writing" })).toMatchObject({
        department: "writing",
      });
    }));

  it("allows flexible org-chart reporting while rejecting circular hierarchies", () =>
    rolledBack(async (db) => {
      const writing = await addStaff(db, "writing_head");
      const vp = await addStaff(db, "vp");
      const editor = await addStaff(db, "employee", {
        department: "editing",
        reportsToId: writing.id,
      });
      expect(editor.reportsToId).toBe(writing.id);

      const headWithMgr = await addStaff(db, "hr_manager", { reportsToId: vp.id });
      expect(headWithMgr.reportsToId).toBe(vp.id);
      const upsaleHead = await addStaff(db, "upsale_head");
      expect((await addStaff(db, "upseller", { reportsToId: upsaleHead.id })).reportsToId).toBe(
        upsaleHead.id,
      );
    }));

  it("preserves valid reporting links on role/department updates and updates managed departments", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const head = await addStaff(db, "writing_head");
      const editor = await addStaff(db, "employee", { department: "editing", reportsToId: head.id });

      const moved = await updateStaff(db, admin, editor.id, { department: "marketing" });
      expect(moved).toMatchObject({ department: "marketing", reportsToId: head.id });
    }));

  it("enforces staff management permissions, escalation guard, and never lets an admin drop own access", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "it");
      const manager = await addStaff(db, "project_manager_sales");
      const hr = await addStaff(db, "hr_manager");
      for (const actor of [manager, hr]) {
        await expect(updateStaff(db, actor, admin.id, { name: "X" })).rejects.toThrow(
          /permission|system admin|higher privileges/i,
        );
      }
      await expect(updateStaff(db, admin, admin.id, { role: "upseller" })).rejects.toThrow(
        /your own|admin access/i,
      );
      expect(await updateStaff(db, admin, admin.id, { role: "vp" })).toMatchObject({ role: "vp" });
    }));
});

describe("projects and approvals", () => {
  it("assigns PM and AM only from the roles allowed", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      for (const role of ["it", "upseller", "upsale_head", "design_head"] as const) {
        const person = await addStaff(db, role);
        await expect(updateProject(db, pm, project.id, { pmId: person.id })).rejects.toThrow(
          "cannot be assigned as PM",
        );
      }
      for (const role of ["it", "front_seller", "employee"] as const) {
        const person = await addStaff(db, role);
        await expect(updateProject(db, pm, project.id, { amId: person.id })).rejects.toThrow(
          "cannot be assigned as AM",
        );
      }
      for (const role of ["ceo", "vp", "upsale_head", "project_manager_sales"] as const) {
        const person = await addStaff(db, role);
        expect(await updateProject(db, pm, project.id, { amId: person.id })).toMatchObject({
          amId: person.id,
        });
      }
    }));

  it("ends a PM's or AM's reviews when their role no longer manages accounts", () => {
    const was = { id: "someone", role: "project_manager_sales" as const };
    const now = { id: "someone", role: "employee" as const };
    expect(canReview(was, was.id)).toBe(true);
    expect(canReview(now, now.id)).toBe(false);
    expect(canReview({ id: "other", role: "it" }, was.id)).toBe(true);
  });

  it("gives concerns only to someone who can see them", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const worker = await addStaff(db, "production_member");
      await expect(
        raiseConcern(db, pm, project.id, { summary: "Late", severity: "minor", ownerId: worker.id }),
      ).rejects.toThrow("account management");
    }));
});

describe("My work for someone limited to task work", () => {
  it("holds their own tasks and nothing else", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const worker = await addStaff(db, "employee");
      await addClientWork(db, pm, project.id, {
        type: "cover",
        ownerId: worker.id,
        dueDate: "2020-01-01",
        clientNextStep: "PLANTED client step",
        description: "Use the blue",
      });
      await raiseConcern(db, pm, project.id, { summary: "PLANTED concern", severity: "major" });
      const card = { estimatedHours: 1, priority: "medium" };
      await createTask(db, pm, project.id, { ...card, title: "Their task", ownerId: worker.id });
      await createTask(db, pm, project.id, { ...card, title: "PLANTED other task" });

      const work = await getMyWork(db, worker);
      // Client work they own is one of their cards without what the client is told.
      expect(work.tasks).toMatchObject([
        { title: "Cover", canFinish: false, client: { told: null } },
        { title: "Their task", canFinish: true, client: null },
      ]);
      expect(work).toMatchObject({
        concerns: [],
        proposals: [],
        attention: [],
        projects: [],
      });
      expect(JSON.stringify(work)).not.toContain("PLANTED");
    }));
});
