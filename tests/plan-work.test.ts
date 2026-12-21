// The client work a plan starts with.
import { and, eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { tasks } from "../src/db/schema";
import { PLAN_CATALOG, PLAN_CODES } from "../src/lib/catalog";
import { addPlan } from "../src/server/plans";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const buy = (
  db: Parameters<typeof addPlan>[0],
  by: Parameters<typeof addPlan>[1],
  projectId: string,
  planCode: string,
) => addPlan(db, by, projectId, { planCode });

const work = (db: Parameters<typeof addPlan>[0], projectId: string) =>
  db
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNotNull(tasks.clientType)));

describe("the work a purchase starts with", () => {
  it("is the plan's list, in Project Onboarded with no date, for the project's PM", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await buy(db, pm, project.id, "publishing_nationwide");
      const made = await work(db, project.id);
      expect(made.map((t) => t.title).sort()).toEqual(
        ["Cover", "Editorial review", "Formatting", "Proofreading", "Publishing"].sort(),
      );
      for (const task of made) {
        expect(task.stage).toBe("onboarded");
        expect(task.dueDate).toBeNull();
        expect(task.assigneeId).toBe(pm.id);
      }
      expect(made.find((t) => t.title === "Publishing")?.clientType).toBe("publishing");
    }));

  it("gives ghostwriting its milestones and marketing bundles none", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await buy(db, pm, project.id, "ghostwriting_amazon");
      const titles = (await work(db, project.id)).map((t) => t.title);
      expect(titles).toEqual(
        expect.arrayContaining(["Outline", "Chapter drafts", "Full manuscript draft", "Publishing"]),
      );
      const other = await addManagedProject(db, "Another");
      await buy(db, other.pm, other.project.id, "marketing_gold_12m");
      expect(await work(db, other.project.id)).toHaveLength(0);
    }));

  it("lists unique keys per plan in the catalog", () => {
    for (const code of PLAN_CODES) {
      const keys = PLAN_CATALOG[code].clientWork.map((w) => w.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("is made once for a purchase, and again for another purchase", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await buy(db, pm, project.id, "publishing_kickstarter");
      await buy(db, pm, project.id, "publishing_kickstarter");
      // Two separate purchases are two sets: each covers its own work.
      expect(await work(db, project.id)).toHaveLength(10);
    }));
});

describe("who may buy a plan", () => {
  it("lets an admin record it on any project, with the standard work made under their name", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await buy(db, admin, project.id, "publishing_nationwide");
      const made = await work(db, project.id);
      expect(made).toHaveLength(5);
      expect(made.every((t) => t.createdById === admin.id)).toBe(true);
    }));
});
