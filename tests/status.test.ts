// Deliverables, the timeline and project status, including the three samples
// from docs/step-1-record.md.
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import type { StaffDto } from "../src/lib/domain";
import { createDeliverable, updateDeliverable } from "../src/server/deliverables";
import { getProjectStatus } from "../src/server/status";
import { listTimeline, logInteraction } from "../src/server/timeline";
import { isOverdue } from "../src/server/urgency";
import { addProject, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

/** The date the samples are written for. */
const NOW = new Date("2026-12-02T12:00:00Z");

const cover = { type: "cover", waitingOn: "team" };

const add = (db: Db, pm: StaffDto, projectId: string, values: object) =>
  createDeliverable(db, pm, projectId, { ...cover, ...values });

const log = (db: Db, pm: StaffDto, projectId: string, values: object) =>
  logInteraction(db, pm, projectId, { kind: "note", summary: "Note", ...values });

const clientSafe = async (db: Db, projectId: string) =>
  (await getProjectStatus(db, projectId, NOW)).recentClientSafeEntries.map((e) => e.summary);

describe("the three sample questions", () => {
  it('A, on track: "When will I see my cover?"', () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db, "The Salt Road");
      await add(db, pm, project.id, { status: "in_progress", dueDate: "2026-12-08" });
      const { deliverables } = await getProjectStatus(db, project.id, NOW);
      expect(deliverables).toMatchObject([{ type: "cover", dueDate: "2026-12-08", overdue: false }]);
    }));

  it('B, waiting on the client: "Why has nothing happened lately?"', () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db, "Quiet Orchard");
      await add(db, pm, project.id, {
        version: 2,
        status: "with_client",
        waitingOn: "client",
        dueDate: "2026-11-25",
      });
      const { deliverables } = await getProjectStatus(db, project.id, NOW);
      expect(deliverables).toMatchObject([
        { version: 2, status: "with_client", waitingOn: "client", overdue: true },
      ]);
    }));

  it('C, gone wrong: "You told me the 20th. Where is my review?"', () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db, "Northbound");
      await add(db, pm, project.id, {
        type: "editorial_review",
        status: "in_progress",
        dueDate: "2026-11-20",
        clientNextStep: "PM confirms a new date",
      });
      await log(db, pm, project.id, {
        occurredAt: "2026-11-23T10:00:00Z",
        summary: "Editor unavailable, report delayed.",
      });
      await log(db, pm, project.id, {
        kind: "call",
        occurredAt: "2026-11-27T15:00:00Z",
        summary: "Client complained that the review is late.",
        clientSafe: true,
      });
      const status = await getProjectStatus(db, project.id, NOW);
      expect(status.deliverables).toMatchObject([
        { overdue: true, clientNextStep: "PM confirms a new date" },
      ]);
      expect(await clientSafe(db, project.id)).toEqual([
        "Client complained that the review is late.",
      ]);
      expect(JSON.stringify(status)).not.toContain("Editor unavailable");
    }));
});

describe("overdue", () => {
  it.each([
    ["the day after the due date", "2026-12-01", "in_progress", true],
    ["on the due date", "2026-12-02", "in_progress", false],
    ["once approved", "2026-11-01", "approved", false],
    ["with no confirmed date", null, "in_progress", false],
  ] as const)("%s", (_, dueDate, status, expected) => {
    expect(isOverdue({ dueDate, status }, "2026-12-02")).toBe(expected);
  });
});

describe("deliverables", () => {
  it("keeps the old due date on the timeline", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const { id } = await add(db, pm, project.id, { dueDate: "2026-11-20" });
      await updateDeliverable(db, pm, id, { dueDate: "2026-12-15" });
      const change = (await listTimeline(db, project.id)).find((e) => /changed/.test(e.summary));
      expect(change).toMatchObject({
        summary: "Cover v1: Due date changed from 20 Nov 2026 to 15 Dec 2026",
        clientSafe: false,
      });
    }));

  it("can clear a date, and records nothing when nothing changes", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const { id } = await add(db, pm, project.id, { dueDate: "2026-11-20" });
      expect(await updateDeliverable(db, pm, id, { dueDate: "" })).toMatchObject({ dueDate: null });
      const count = (await listTimeline(db, project.id)).length;
      await updateDeliverable(db, pm, id, { dueDate: null, waitingOn: "team" });
      expect(await listTimeline(db, project.id)).toHaveLength(count);
    }));

  it("requires saying who has the next move", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await expect(createDeliverable(db, pm, project.id, { type: "cover" })).rejects.toThrow(
        /waiting on/,
      );
    }));
});

describe("logging interactions", () => {
  it("is internal unless marked client-safe", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await log(db, pm, project.id, {});
      expect(await clientSafe(db, project.id)).toEqual([]);
    }));

  it("does not let a person write a record change", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await expect(log(db, pm, project.id, { kind: "record_change" })).rejects.toThrow(/kind/);
    }));

  it("rejects a time in the future", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const occurredAt = new Date(Date.now() + 86_400_000).toISOString();
      await expect(log(db, pm, project.id, { occurredAt })).rejects.toThrow(/future/);
    }));

  it("stops offering a corrected entry to the client, even if the correction is internal", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const { id } = await log(db, pm, project.id, { summary: "Wrong", clientSafe: true });
      const fix = await log(db, pm, project.id, { summary: "Shared by mistake", correctsEntryId: id });
      expect(await clientSafe(db, project.id)).toEqual([]);
      const timeline = await listTimeline(db, project.id);
      expect(timeline.find((e) => e.id === id)).toMatchObject({
        summary: "Wrong",
        correctedById: fix.id,
      });
    }));

  it("allows one correction per entry", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const { id } = await log(db, pm, project.id, {});
      await log(db, pm, project.id, { correctsEntryId: id });
      await expect(log(db, pm, project.id, { correctsEntryId: id })).rejects.toThrow(
        /already been corrected/,
      );
    }));

  it("cannot correct an entry on another project", () =>
    rolledBack(async (db) => {
      const first = await addProject(db);
      const second = await addProject(db);
      const { id } = await log(db, first.pm, first.project.id, {});
      await expect(
        log(db, second.pm, second.project.id, { correctsEntryId: id }),
      ).rejects.toThrow(/not on this project/);
    }));
});

describe("project status", () => {
  it("reports when anything on the project last changed", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await log(db, pm, project.id, { occurredAt: "2026-01-01T00:00:00Z" });
      const { lastUpdatedAt } = await getProjectStatus(db, project.id);
      expect(Date.parse(lastUpdatedAt)).toBeGreaterThanOrEqual(Date.parse(project.updatedAt));
    }));
});
