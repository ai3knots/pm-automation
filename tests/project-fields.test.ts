// What a project records about itself, and the account managers beside the
// primary one: what they gain, and what stays with the primary.
import { describe, expect, it } from "vitest";

import { parseTags } from "../src/lib/domain";
import { listBoardDeliverables } from "../src/server/boards";
import { createLead } from "../src/server/leads";
import { createDeliverable } from "../src/server/deliverables";
import { raiseConcern } from "../src/server/health";
import { getMyWork } from "../src/server/my-work";
import { createProject, listProjects, updateProject } from "../src/server/projects";
import { canApproveComplimentary, listOverAllowance } from "../src/server/revision-work";
import { updateStaff } from "../src/server/staff";
import { getProjectStatus } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const record = {
  icon: "leaf",
  color: "teal",
  startDate: "2026-12-01",
  endDate: "2027-03-31",
  description: "HIDDEN-description",
  tags: ["HIDDEN-tag", " Debut ", "debut"],
  budgetCents: 987_650,
  estimatedHours: 432.25,
} as const;

describe("project fields", () => {
  it("are saved, with whoever made the project as its lead", () =>
    rolledBack(async (db) => {
      const maker = await addStaff(db, "upsale_head");
      const client = await createLead(db, maker, { name: "Test Client", paid: true });
      const project = await createProject(db, maker, {
        clientId: client.id,
        bookTitle: "Open Water",
        ...record,
      });
      expect(project).toMatchObject({
        ...record,
        tags: ["HIDDEN-tag", "Debut"],
        createdById: maker.id,
        createdByName: maker.name,
        additionalAms: [],
      });
      await expect(
        updateProject(db, maker, project.id, { createdById: maker.id }),
      ).rejects.toMatchObject({ status: 400 });
    }));

  it("start empty, apart from the picture", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      expect(project).toMatchObject({
        icon: "book",
        color: "blue",
        startDate: null,
        endDate: null,
        description: null,
        tags: [],
        budgetCents: null,
        estimatedHours: null,
      });
    }));

  it("refuse an end before the start, and odd amounts", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const save = (values: object) => updateProject(db, pm, project.id, values);
      await save({ startDate: "2026-12-10" });
      await expect(save({ endDate: "2026-12-09" })).rejects.toThrow("before the start date");
      await save({ endDate: "2026-12-10" });
      await expect(save({ startDate: "2026-12-11" })).rejects.toThrow("before the start date");
      await expect(save({ budgetCents: -1 })).rejects.toThrow("negative");
      await expect(save({ budgetCents: 10.5 })).rejects.toThrow("whole cents");
      await expect(save({ estimatedHours: 1.1 })).rejects.toThrow("quarters");
      await expect(save({ tags: ["a,b"] })).rejects.toThrow("comma");
      await expect(save({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })).rejects.toThrow(
        "At most 10",
      );
    }));

  it("are recorded when they change, without copying the description", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const latest = async () => (await listTimeline(db, project.id))[0];
      await updateProject(db, pm, project.id, record);
      const { summary } = await latest();
      expect(summary).toContain('Tags changed from none to "HIDDEN-tag, Debut"');
      expect(summary).toContain("Budget changed from none to $9,876.50");
      expect(summary).toContain("Start date changed from none to 1 Dec 2026");
      expect(summary).toContain("Icon changed from Book to Leaf");
      expect(summary).toContain("Description edited");
      expect(JSON.stringify(await listTimeline(db, project.id))).not.toContain("HIDDEN-description");

      const entries = (await listTimeline(db, project.id)).length;
      await updateProject(db, pm, project.id, record);
      expect(await listTimeline(db, project.id)).toHaveLength(entries);
    }));

  it("stay out of project status", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const other = await addStaff(db, "upseller", { name: "HIDDEN-other-am" });
      await updateProject(db, pm, project.id, { ...record, amId: pm.id, additionalAmIds: [other.id] });
      const status = JSON.stringify(await getProjectStatus(db, project.id));
      expect(status).not.toMatch(/HIDDEN|987650|432\.25|2027-03-31|budget|createdBy/i);
    }));

  it("splits typed tags", () => {
    expect(parseTags(" Memoir,US  launch, ,memoir ")).toEqual(["Memoir", "US launch"]);
    expect(parseTags("")).toEqual([]);
  });
});

describe("additional account managers", () => {
  async function team(db: Parameters<Parameters<typeof rolledBack>[0]>[0]) {
    const made = await addManagedProject(db);
    const primary = await addStaff(db, "upseller", { name: "Primary Person" });
    const second = await addStaff(db, "upsale_head", { name: "Second Person" });
    const project = await updateProject(db, made.pm, made.project.id, {
      amId: primary.id,
      additionalAmIds: [second.id],
    });
    return { ...made, project, primary, second };
  }

  it("sit beside a primary one, who is not listed twice", () =>
    rolledBack(async (db) => {
      const { pm, project, primary, second } = await team(db);
      const save = (values: object) => updateProject(db, pm, project.id, values);
      expect(project).toMatchObject({
        amId: primary.id,
        additionalAms: [{ id: second.id, name: "Second Person" }],
      });
      expect(await save({ additionalAmIds: [primary.id, second.id, second.id] })).toMatchObject({
        additionalAms: [{ id: second.id }],
      });
      await expect(save({ amId: null })).rejects.toThrow("needs a primary one");

      const swapped = await save({ amId: second.id });
      expect(swapped).toMatchObject({ amId: second.id, additionalAms: [] });
      expect((await listTimeline(db, project.id))[0].summary).toBe(
        "AM changed from Primary Person to Second Person; " +
          "Additional AMs changed from Second Person to none",
      );
      expect(await save({ amId: null })).toMatchObject({ amId: null });
      await expect(save({ additionalAmIds: [second.id] })).rejects.toThrow("needs a primary one");
    }));

  it("need a role that manages accounts, and stay on record after leaving", () =>
    rolledBack(async (db) => {
      const { pm, project, primary, second } = await team(db);
      const admin = await addStaff(db, "admin");
      for (const role of ["it", "front_seller", "writing_head"] as const) {
        const person = await addStaff(db, role);
        await expect(
          updateProject(db, pm, project.id, { additionalAmIds: [person.id] }),
        ).rejects.toThrow("cannot be assigned as AM");
      }
      const gone = await addStaff(db, "upseller");
      await updateStaff(db, admin, gone.id, { isActive: false });
      await expect(
        updateProject(db, pm, project.id, { additionalAmIds: [gone.id] }),
      ).rejects.toThrow("not an active staff member");

      await updateStaff(db, admin, second.id, { isActive: false });
      const kept = await updateProject(db, pm, project.id, {
        genre: "Memoir",
        additionalAmIds: [second.id],
      });
      expect(kept).toMatchObject({ amId: primary.id, additionalAms: [{ id: second.id }] });
    }));

  it("have the project in their work, but do not approve complimentary work", () =>
    rolledBack(async (db) => {
      const { pm, project, primary, second } = await team(db);
      await createDeliverable(db, pm, project.id, {
        type: "cover",
        waitingOn: "team",
        dueDate: "2020-01-01",
      });
      await raiseConcern(db, pm, project.id, { summary: "Late", severity: "major" });
      const outsider = await addStaff(db, "upseller");

      expect(await listProjects(db, { mineFor: second.id })).toHaveLength(1);
      expect(await listProjects(db, { mineFor: outsider.id })).toHaveLength(0);
      const work = await getMyWork(db, second);
      expect(work.projects).toHaveLength(1);
      expect(work.concerns).toHaveLength(1);
      expect(work.attention.map((item) => item.kind)).toContain("deliverable");
      expect(
        (await listBoardDeliverables(db, second, { mine: true })).length,
      ).toBeGreaterThan(0);
      expect(await listBoardDeliverables(db, outsider, { mine: true })).toHaveLength(0);
      expect(await listOverAllowance(db, second)).toEqual([]);
      expect(canApproveComplimentary(primary, project.amId)).toBe(true);
      expect(canApproveComplimentary(second, project.amId)).toBe(false);
    }));
});
