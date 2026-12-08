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
import { createDeliverable } from "../src/server/deliverables";
import { raiseConcern } from "../src/server/health";
import { getMyWork } from "../src/server/my-work";
import { updateProject } from "../src/server/projects";
import { canReview } from "../src/server/reviews";
import { canApproveComplimentary } from "../src/server/revision-work";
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
  it("needs a department for employees and keeps none for others", () =>
    rolledBack(async (db) => {
      await expect(addStaff(db, "employee", { department: null })).rejects.toThrow(
        "Choose their department",
      );
      expect(await addStaff(db, "upseller", { department: "writing" })).toMatchObject({
        department: null,
      });
    }));

  it("accepts only a head who covers the department", () =>
    rolledBack(async (db) => {
      const writing = await addStaff(db, "writing_head");
      const design = await addStaff(db, "design_head");
      const editor = await addStaff(db, "employee", {
        department: "editing",
        reportsToId: writing.id,
      });
      expect(editor.reportsToId).toBe(writing.id);
      await expect(
        addStaff(db, "employee", { department: "editing", reportsToId: design.id }),
      ).rejects.toThrow("cannot be their head");

      const upsaleHead = await addStaff(db, "upsale_head");
      expect((await addStaff(db, "upseller", { reportsToId: upsaleHead.id })).reportsToId).toBe(
        upsaleHead.id,
      );
      await expect(addStaff(db, "hr_manager", { reportsToId: upsaleHead.id })).rejects.toThrow(
        "cannot be their head",
      );
    }));

  it("drops links that no longer fit when someone changes role or department", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const head = await addStaff(db, "writing_head");
      const editor = await addStaff(db, "employee", { department: "editing", reportsToId: head.id });
      const writer = await addStaff(db, "employee", { department: "writing", reportsToId: head.id });

      const moved = await updateStaff(db, admin, editor.id, { department: "marketing" });
      expect(moved).toMatchObject({ department: "marketing", reportsToId: null });

      await updateStaff(db, admin, head.id, { role: "design_head" });
      const after = (await listStaff(db)).find((s) => s.id === writer.id);
      expect(after?.reportsToId).toBeNull();

      const promoted = await updateStaff(db, admin, writer.id, { role: "marketing_head" });
      expect(promoted).toMatchObject({ department: null, reportsToId: null });
    }));

  it("lets only an admin manage staff, and never lets one give up their own access", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "it");
      const manager = await addStaff(db, "project_manager_sales");
      const hr = await addStaff(db, "hr_manager");
      for (const actor of [manager, hr]) {
        await expect(updateStaff(db, actor, admin.id, { name: "X" })).rejects.toThrow(
          "Only an admin",
        );
      }
      await expect(updateStaff(db, admin, admin.id, { role: "upseller" })).rejects.toThrow(
        "your own admin access",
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

  it("ends a PM's or AM's approvals when their role no longer manages accounts", () => {
    const was = { id: "someone", role: "project_manager_sales" as const };
    const now = { id: "someone", role: "employee" as const };
    expect(canReview(was, was.id)).toBe(true);
    expect(canReview(now, now.id)).toBe(false);
    expect(canApproveComplimentary(was, was.id)).toBe(true);
    expect(canApproveComplimentary(now, now.id)).toBe(false);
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
      await createDeliverable(db, pm, project.id, {
        type: "cover",
        waitingOn: "team",
        ownerId: worker.id,
        dueDate: "2020-01-01",
        clientNextStep: "PLANTED client step",
        internalNextStep: "Use the blue",
      });
      await raiseConcern(db, pm, project.id, { summary: "PLANTED concern", severity: "major" });
      const card = { estimatedHours: 1, priority: "medium" };
      await createTask(db, pm, project.id, { ...card, title: "Their task", ownerId: worker.id });
      await createTask(db, pm, project.id, { ...card, title: "PLANTED other task" });

      const work = await getMyWork(db, worker);
      // Client work they own is one of their cards, without what the client is told,
      // and cannot be ticked off from here.
      expect(work.tasks).toMatchObject([
        { title: "Cover", canFinish: false, client: { told: null } },
        { title: "Their task", canFinish: true, client: null },
      ]);
      expect(work).toMatchObject({
        concerns: [],
        proposals: [],
        overAllowance: [],
        reviews: [],
        attention: [],
        projects: [],
      });
      expect(JSON.stringify(work)).not.toContain("PLANTED");
    }));
});
