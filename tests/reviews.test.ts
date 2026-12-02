// Step 3.2: internal review. Nothing reaches the client without it.
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { COVER_CHECKS, type StaffDto } from "../src/lib/domain";
import { createDeliverable, getDeliverable, updateDeliverable } from "../src/server/deliverables";
import { getMyWork } from "../src/server/my-work";
import { updateProject } from "../src/server/projects";
import { reviewDeliverable } from "../src/server/reviews";
import { getProjectStatus } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { createVersion, listVersions, updateVersion } from "../src/server/versions";
import { addProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const allPassed = Object.fromEntries(COVER_CHECKS.map((c) => [c.key, true]));

/** A project with a PM, and one deliverable on it. */
async function setUp(db: Db, values: object = {}) {
  const made = await addProject(db);
  const project = await updateProject(db, made.pm, made.project.id, { pmId: made.pm.id });
  const item = await createDeliverable(db, made.pm, project.id, {
    type: "cover",
    waitingOn: "team",
    ...values,
  });
  const act = (actor: StaffDto, action: string, extra: object = {}, version = item.version) =>
    reviewDeliverable(db, actor, item.id, { action, version, ...extra });
  return { pm: made.pm, project, item, act };
}

describe("the gate", () => {
  it.each(["internal_review", "with_client", "approved"])(
    "does not let a deliverable be created as %s",
    (status) =>
      rolledBack(async (db) => {
        await expect(setUp(db, { status })).rejects.toThrow(/through internal review/);
      }),
  );

  it.each(["internal_review", "with_client", "approved"])(
    "does not let the status be typed in as %s",
    (status) =>
      rolledBack(async (db) => {
        const { pm, item } = await setUp(db);
        await expect(updateDeliverable(db, pm, item.id, { status })).rejects.toThrow();
      }),
  );

  it("takes a version from submission to the client, recording each step", () =>
    rolledBack(async (db) => {
      const { pm, project, item, act } = await setUp(db, { dueDate: "2026-12-20" });
      expect(await act(pm, "submit")).toMatchObject({
        status: "internal_review",
        review: "awaiting_review",
      });
      await expect(act(pm, "send")).rejects.toThrow(/needs internal approval/);
      expect(await act(pm, "approve", { checks: allPassed })).toMatchObject({
        status: "internal_review",
        review: "ready_to_send",
      });
      expect(await act(pm, "send", { dueDate: "2026-12-28" })).toMatchObject({
        status: "with_client",
        waitingOn: "client",
        dueDate: "2026-12-28",
        review: "sent",
      });
      const [version] = await listVersions(db, item.id);
      expect(version.events.map((e) => [e.kind, e.actorName, e.ownWork])).toEqual([
        ["submitted", pm.name, false],
        ["approved", pm.name, true],
        ["sent_to_client", pm.name, false],
      ]);
      const timeline = JSON.stringify(await listTimeline(db, project.id));
      expect(timeline).toContain("Cover v1: Approved internally");
      expect(timeline).toContain("Due date changed from 20 Dec 2026 to 28 Dec 2026");
      expect(await updateDeliverable(db, pm, item.id, { status: "approved" })).toMatchObject({
        status: "approved",
      });
    }));
});

describe("cover checks", () => {
  it("are the six from the SOP", () => {
    expect(COVER_CHECKS).toHaveLength(6);
  });

  it("must be answered, and any failure needs a written reason", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await setUp(db);
      await act(pm, "submit");
      await expect(act(pm, "approve")).rejects.toThrow(/six cover checks/);
      await expect(act(pm, "approve", { checks: { spellingCorrect: true } })).rejects.toThrow(
        /every cover check/,
      );
      const checks = { ...allPassed, frontAndBackConsistent: false };
      await expect(act(pm, "approve", { checks, overrideReason: "  " })).rejects.toThrow(
        /give a reason.*Front and back/,
      );
      await act(pm, "approve", { checks, overrideReason: "eBook only: no back cover" });
      const [version] = await listVersions(db, item.id);
      expect(version.events[1]).toMatchObject({
        checks: { frontAndBackConsistent: false },
        overrideReason: "eBook only: no back cover",
      });
    }));

  it("do not apply to other deliverables", () =>
    rolledBack(async (db) => {
      const { pm, act } = await setUp(db, { type: "editorial_review" });
      await act(pm, "submit");
      await expect(act(pm, "approve")).resolves.toMatchObject({ review: "ready_to_send" });
    }));

  it("cannot be skipped by changing the type after approval", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await setUp(db, { type: "manuscript" });
      await act(pm, "submit");
      await act(pm, "approve");
      await expect(updateDeliverable(db, pm, item.id, { type: "cover" })).rejects.toThrow(
        /type cannot change/,
      );
    }));
});

describe("who decides", () => {
  it("is the project's PM or an admin", () =>
    rolledBack(async (db) => {
      const { pm, act } = await setUp(db);
      await act(pm, "submit");
      for (const role of ["pm", "am"] as const) {
        const other = await addStaff(db, role);
        await expect(act(other, "approve", { checks: allPassed })).rejects.toThrow(/PM or an admin/);
        await expect(act(other, "return", { comment: "No" })).rejects.toThrow(/PM or an admin/);
      }
      const admin = await addStaff(db, "admin");
      await expect(act(admin, "approve", { checks: allPassed })).resolves.toBeTruthy();
    }));

  it("cannot be done on a version they have not seen", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await setUp(db);
      await createVersion(db, pm, item.id, {});
      await expect(act(pm, "submit", {}, 1)).rejects.toThrow(/no longer the current version/);
    }));
});

describe("returns and fixed versions", () => {
  it("needs a reason, and the fix goes in a new version", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await setUp(db);
      await act(pm, "submit");
      await expect(act(pm, "return", { comment: " " })).rejects.toThrow(/what needs fixing/);
      expect(await act(pm, "return", { comment: "Title is misspelled" })).toMatchObject({
        status: "in_progress",
        review: "returned",
      });
      await expect(act(pm, "submit")).rejects.toThrow(/Start a new version/);
      await createVersion(db, pm, item.id, {});
      await expect(act(pm, "submit", {}, 2)).resolves.toMatchObject({ review: "awaiting_review" });
    }));

  it("can withdraw an approval before anything is sent", () =>
    rolledBack(async (db) => {
      const { pm, act } = await setUp(db);
      await act(pm, "submit");
      await act(pm, "approve", { checks: allPassed });
      await act(pm, "return", { comment: "Approved by mistake" });
      await expect(act(pm, "send")).rejects.toThrow(/needs internal approval/);
    }));

  it("lets an approval lapse if the status is moved away by hand", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await setUp(db);
      await act(pm, "submit");
      await act(pm, "approve", { checks: allPassed });
      await updateDeliverable(db, pm, item.id, { status: "in_progress" });
      expect((await getDeliverable(db, item.id)).review).toBe("lapsed");
      await expect(act(pm, "send")).rejects.toThrow(/needs internal approval/);
      await expect(act(pm, "submit")).rejects.toThrow(/Start a new version/);
    }));

  it("fixes a version's note and link once it has a decision", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await setUp(db);
      const [version] = await listVersions(db, item.id);
      await act(pm, "submit");
      await updateVersion(db, pm, version.id, { note: "Still editable while only submitted" });
      await act(pm, "approve", { checks: allPassed });
      await expect(updateVersion(db, pm, version.id, { note: "x" })).rejects.toThrow(
        /no longer changes/,
      );
    }));

  it.each([
    ["updated", "update version_events set comment = 'changed'"],
    ["deleted", "delete from version_events"],
  ])("never lets decisions be %s", (_, statement) =>
    rolledBack(async (db) => {
      const { pm, act } = await setUp(db);
      await act(pm, "submit");
      const error = await db.execute(statement).then(
        () => null,
        (e: Error) => e,
      );
      expect(String(error?.cause)).toMatch(/append-only/);
    }),
  );
});

describe("visibility", () => {
  it("queues reviews for the project's PM and admins only", () =>
    rolledBack(async (db) => {
      const { pm, project, act } = await setUp(db);
      await act(pm, "submit");
      const queue = async (staff: StaffDto) =>
        (await getMyWork(db, staff)).reviews.filter((r) => r.projectId === project.id);
      expect(await queue(pm)).toMatchObject([{ title: "Cover v1", state: "awaiting_review" }]);
      expect(await queue(await addStaff(db, "admin"))).toHaveLength(1);
      expect(await queue(await addStaff(db, "am"))).toEqual([]);
      await act(pm, "approve", { checks: allPassed });
      expect(await queue(pm)).toMatchObject([{ state: "ready_to_send" }]);
      await act(pm, "send");
      expect(await queue(pm)).toEqual([]);
    }));

  it("keeps review comments and reasons out of project status", () =>
    rolledBack(async (db) => {
      const { pm, project, act } = await setUp(db);
      await act(pm, "submit");
      await act(pm, "approve", {
        checks: { ...allPassed, fitsGenre: false },
        overrideReason: "PRIVATE-REASON",
        comment: "PRIVATE-COMMENT",
      });
      expect(JSON.stringify(await getProjectStatus(db, project.id))).not.toContain("PRIVATE");
    }));
});
