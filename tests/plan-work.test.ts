// The client work a plan starts with, what it follows, and what finishing it sets off.
import { and, eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { taskDependencies, tasks } from "../src/db/schema";
import { PLAN_CATALOG, PLAN_CODES } from "../src/lib/catalog";
import { addPlan } from "../src/server/plans";
import { getCardPage } from "../src/server/card-views";
import { addDependency } from "../src/server/task-dependencies";
import { addManagedProject, addStaff, approveByClient, sendToClient, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const buy = (db: Parameters<typeof addPlan>[0], by: Parameters<typeof addPlan>[1], projectId: string, planCode: string) =>
  addPlan(db, by, projectId, { planCode });

const work = (db: Parameters<typeof addPlan>[0], projectId: string) =>
  db
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNotNull(tasks.clientType)));

describe("the work a purchase starts with", () => {
  it("is the plan's list, in To Do with no date, for the project's PM", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await buy(db, pm, project.id, "publishing_nationwide");
      const made = await work(db, project.id);
      expect(made.map((t) => t.title).sort()).toEqual(
        ["Cover", "Editorial review", "Formatting", "Proofreading", "Publishing"].sort(),
      );
      for (const task of made) {
        expect(task.stage).toBe("todo");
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

  it("lists only work that names itself or its type, and only keys that exist", () => {
    for (const code of PLAN_CODES) {
      const keys = PLAN_CATALOG[code].clientWork.map((w) => w.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const item of PLAN_CATALOG[code].clientWork) {
        for (const before of item.after ?? []) expect(keys).toContain(before);
      }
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

describe("what a card follows", () => {
  it("is shown while it is unfinished, and never stops a move", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await buy(db, pm, project.id, "publishing_nationwide");
      const made = await work(db, project.id);
      const publishing = made.find((t) => t.title === "Publishing")!;
      const page = await getCardPage(db, pm, publishing.id);
      expect(page.waitingFor.sort()).toEqual(["Cover", "Editorial review"]);
      // Advice only: it can be started anyway.
      await db.update(tasks).set({ stage: "in_progress" }).where(eq(tasks.id, publishing.id));
    }));

  it("refuses work that waits for itself, in a circle, or on another project", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await buy(db, pm, project.id, "publishing_nationwide");
      const made = await work(db, project.id);
      const id = (title: string) => made.find((t) => t.title === title)!.id;
      await expect(addDependency(db, id("Cover"), id("Cover"))).rejects.toThrow(/itself/);
      // Publishing already follows Cover.
      await expect(addDependency(db, id("Cover"), id("Publishing"))).rejects.toThrow(/itself/);
      const other = await addManagedProject(db, "Other Book");
      await buy(db, other.pm, other.project.id, "publishing_nationwide");
      const theirs = (await work(db, other.project.id))[0];
      await expect(addDependency(db, id("Cover"), theirs.id)).rejects.toThrow(/same project/);
      const internal = (
        await db.insert(tasks).values({
          projectId: project.id, title: "Internal", assigneeId: pm.id, createdById: pm.id, estimatedHours: 1, priority: "medium",
        }).returning()
      )[0];
      await expect(addDependency(db, id("Cover"), internal.id)).rejects.toThrow(/client work/);
    }));
});

describe("what finishing client work sets off", () => {
  const titlesOf = async (db: Parameters<typeof addPlan>[0], projectId: string) =>
    (await db.select({ title: tasks.title, clientType: tasks.clientType }).from(tasks).where(eq(tasks.projectId, projectId)))
      .filter((t) => t.clientType === null)
      .map((t) => t.title);

  it("tells the PM pre-publishing can start when the cover is approved, and publishing when all it follows is", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await buy(db, pm, project.id, "publishing_nationwide");
      const made = await work(db, project.id);
      const id = (title: string) => made.find((t) => t.title === title)!.id;

      await sendToClient(db, id("Cover"));
      await approveByClient(db, id("Cover"));
      let cards = await titlesOf(db, project.id);
      expect(cards).toContain("Start pre-publishing preparations: Test Book");
      expect(cards.some((t) => t.startsWith("Publishing can start"))).toBe(false);

      await sendToClient(db, id("Editorial review"));
      await approveByClient(db, id("Editorial review"));
      cards = await titlesOf(db, project.id);
      expect(cards).toContain("Publishing can start: Test Book");
      const card = (await db.select().from(tasks).where(eq(tasks.title, "Publishing can start: Test Book")))[0];
      expect(card.assigneeId).toBe(pm.id);
      expect(card.clientType).toBeNull();
      const stillWaiting = await db.select().from(taskDependencies);
      expect(stillWaiting.length).toBeGreaterThan(0);
    }));

  it("does not repeat a card that is still open", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await buy(db, pm, project.id, "publishing_nationwide");
      await buy(db, pm, project.id, "publishing_kickstarter");
      const covers = (await work(db, project.id)).filter((t) => t.title === "Cover");
      for (const cover of covers) {
        await sendToClient(db, cover.id);
        await approveByClient(db, cover.id);
      }
      const cards = (await titlesOf(db, project.id)).filter((t) => t.startsWith("Start pre-publishing"));
      expect(cards).toHaveLength(1);
    }));
});

describe("who may buy a plan", () => {
  it("lets any staff member record it, with the standard work made under their name", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const seller = await addStaff(db, "front_seller");
      await buy(db, seller, project.id, "publishing_nationwide");
      const made = await work(db, project.id);
      expect(made).toHaveLength(5);
      expect(made.every((t) => t.createdById === seller.id)).toBe(true);
    }));
});
