// Client health, concerns, and the hold on offering extra services.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { healthEvents } from "../src/db/schema";
import { effectiveRating } from "../src/lib/health";
import {
  getProjectHealth,
  healthSummaries,
  pitchBlocks,
  raiseConcern,
  recordHealth,
  updateConcern,
} from "../src/server/health";
import { getMyWork } from "../src/server/my-work";
import { addPlan } from "../src/server/plans";
import { createProject } from "../src/server/projects";
import { getProjectStatus } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const minor = { severity: "minor" as const };
const major = { severity: "major" as const };

describe("the rating that applies", () => {
  it("is never Green just because nobody has said", () => {
    expect(effectiveRating(null, [])).toBeNull();
  });

  it("is the worse of what was recorded and what open concerns require", () => {
    expect(effectiveRating("green", [])).toBe("green");
    expect(effectiveRating("green", [minor])).toBe("yellow");
    expect(effectiveRating("green", [minor, major])).toBe("red");
    expect(effectiveRating("red", [minor])).toBe("red");
    expect(effectiveRating(null, [minor])).toBe("yellow");
  });
});

describe("concerns", () => {
  it("go to the project's PM unless someone else is named", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const health = await raiseConcern(db, pm, project.id, {
        summary: "Slow to reply",
        severity: "minor",
      });
      expect(health).toMatchObject({
        rating: "yellow",
        concerns: [{ ownerId: pm.id, raisedBy: pm.name, source: "staff", status: "open" }],
      });
    }));

  it("need an active owner", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await expect(
        raiseConcern(db, pm, project.id, {
          summary: "Unhappy",
          severity: "major",
          ownerId: "00000000-0000-4000-8000-000000000000",
        }),
      ).rejects.toMatchObject({ status: 400 });
    }));

  it("can be resolved with a reason, reopened, and are all on the timeline", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const raised = await raiseConcern(db, pm, project.id, {
        summary: "Dates missed twice",
        severity: "major",
      });
      const { id } = raised.concerns[0];

      await expect(updateConcern(db, pm, id, { status: "resolved" })).rejects.toThrow(
        "how it was resolved",
      );
      const resolved = await updateConcern(db, pm, id, {
        status: "resolved",
        resolution: "New dates agreed",
      });
      expect(resolved).toMatchObject({
        rating: null,
        concerns: [{ status: "resolved", resolvedBy: pm.name, resolution: "New dates agreed" }],
      });
      await expect(updateConcern(db, pm, id, { severity: "minor" })).rejects.toMatchObject({
        status: 409,
      });

      const reopened = await updateConcern(db, pm, id, { status: "open" });
      expect(reopened).toMatchObject({
        rating: "red",
        concerns: [{ status: "open", resolution: null, resolvedAt: null }],
      });
      await updateConcern(db, pm, id, { severity: "minor" });

      const entries = await listTimeline(db, project.id);
      const summaries = entries.map((e) => e.summary).join("\n");
      expect(summaries).toContain('Major concern raised: "Dates missed twice"');
      expect(summaries).toContain("resolved: New dates agreed");
      expect(summaries).toContain("reopened");
      expect(summaries).toContain("Seriousness changed from Major to Minor");
      expect(entries.every((e) => !e.clientSafe)).toBe(true);
    }));

  it("when major, are first in line for the PM, AM and owner", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const owner = await addStaff(db, "am");
      const bystander = await addStaff(db, "am");
      await raiseConcern(db, pm, project.id, { summary: "Small thing", severity: "minor" });
      await raiseConcern(db, pm, project.id, {
        summary: "Wants a refund",
        severity: "major",
        ownerId: owner.id,
      });
      for (const person of [pm, owner]) {
        expect((await getMyWork(db, person)).concerns).toMatchObject([{ summary: "Wants a refund" }]);
      }
      expect((await getMyWork(db, bystander)).concerns).toEqual([]);
    }));
});

describe("ratings", () => {
  it("are kept as history, and a concern can hold a book below them", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await recordHealth(db, pm, project.id, { rating: "yellow", reason: "Quiet for weeks" });
      await recordHealth(db, pm, project.id, {
        rating: "green",
        reason: "Back and happy",
        checkpoint: "welcome_call",
      });
      const health = await raiseConcern(db, pm, project.id, {
        summary: "Asked about delays",
        severity: "minor",
      });
      expect(health.rating).toBe("yellow");
      expect(health.recorded).toMatchObject({ rating: "green", checkpoint: "welcome_call" });
      expect(health.history.map((e) => e.rating)).toEqual(["green", "yellow"]);
      expect((await healthSummaries(db, [project.id])).get(project.id)).toEqual({
        rating: "yellow",
        openConcerns: 1,
      });
      expect((await listTimeline(db, project.id)).map((e) => e.summary)).toContain(
        "Health rated Green (after the welcome call): Back and happy",
      );
    }));

  it("need a reason", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await expect(
        recordHealth(db, pm, project.id, { rating: "green", reason: " " }),
      ).rejects.toMatchObject({ status: 400 });
    }));

  it("cannot be edited or deleted", async () => {
    for (const change of [
      (db: Db) => db.update(healthEvents).set({ rating: "green" }),
      (db: Db) => db.delete(healthEvents).where(eq(healthEvents.rating, "red")),
    ]) {
      await rolledBack(async (db) => {
        const { pm, project } = await addManagedProject(db);
        await recordHealth(db, pm, project.id, { rating: "red", reason: "Complaint" });
        await expect(change(db)).rejects.toMatchObject({
          cause: { message: expect.stringContaining("append-only") },
        });
      });
    }
  });
});

describe("offering extra services", () => {
  /** The same client with a second book. */
  async function twoBooks(db: Db) {
    const first = await addManagedProject(db, "First Book");
    const second = await createProject(db, first.pm, {
      clientId: first.client.id,
      bookTitle: "Second Book",
    });
    return { ...first, second };
  }

  it("is on hold for all a client's books while one has a major concern", () =>
    rolledBack(async (db) => {
      const { pm, client, project, second } = await twoBooks(db);
      const raised = await raiseConcern(db, pm, project.id, {
        summary: "Formal complaint",
        severity: "major",
      });
      const hold = [{ projectId: project.id, bookTitle: "First Book", reason: "major_concern" }];
      expect(await pitchBlocks(db, client.id)).toEqual(hold);
      expect((await getProjectHealth(db, second.id)).pitchBlocks).toEqual(hold);

      await updateConcern(db, pm, raised.concerns[0].id, {
        status: "resolved",
        resolution: "Settled",
      });
      expect(await pitchBlocks(db, client.id)).toEqual([]);
    }));

  it("is on hold while a book is rated Red, but not for a minor concern", () =>
    rolledBack(async (db) => {
      const { pm, client, project } = await addManagedProject(db);
      await raiseConcern(db, pm, project.id, { summary: "Slow replies", severity: "minor" });
      expect(await pitchBlocks(db, client.id)).toEqual([]);
      await recordHealth(db, pm, project.id, { rating: "red", reason: "Angry on the phone" });
      expect(await pitchBlocks(db, client.id)).toMatchObject([{ reason: "red_rating" }]);
    }));

  it("leaves other clients alone", () =>
    rolledBack(async (db) => {
      const troubled = await addManagedProject(db);
      const content = await addManagedProject(db);
      await raiseConcern(db, troubled.pm, troubled.project.id, {
        summary: "Complaint",
        severity: "major",
      });
      expect(await pitchBlocks(db, content.client.id)).toEqual([]);
      await addPlan(db, content.pm, content.project.id, { planCode: "publishing_kickstarter" });
    }));

  it("means a new purchase is recorded only with a written reason", () =>
    rolledBack(async (db) => {
      const { pm, project, second } = await twoBooks(db);
      await raiseConcern(db, pm, project.id, { summary: "Complaint", severity: "major" });
      const purchase = { planCode: "publishing_kickstarter" };
      await expect(addPlan(db, pm, second.id, purchase)).rejects.toMatchObject({ status: 409 });
      await expect(
        addPlan(db, pm, second.id, { ...purchase, blockedReason: "  " }),
      ).rejects.toMatchObject({ status: 409 });

      await addPlan(db, pm, second.id, {
        ...purchase,
        blockedReason: "Bought before the complaint",
      });
      expect((await listTimeline(db, second.id)).map((e) => e.summary).join(" | ")).toContain(
        "Recorded while offering services was on hold: Bought before the complaint",
      );
    }));

  it("never reaches project status", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await raiseConcern(db, pm, project.id, { summary: "Privately furious", severity: "major" });
      await recordHealth(db, pm, project.id, { rating: "red", reason: "Threatened to leave" });
      const status = JSON.stringify(await getProjectStatus(db, project.id));
      expect(status).not.toContain("Privately furious");
      expect(status).not.toContain("Threatened to leave");
    }));
});
