// Step 3.3: what the client decided, recorded by staff.
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { deliverables, deliverableVersions } from "../src/db/schema";
import { dateIn } from "../src/lib/dates";
import type { StaffDto } from "../src/lib/domain";
import { createDeliverable, getDeliverable, updateDeliverable } from "../src/server/deliverables";
import { updateProject } from "../src/server/projects";
import { reviewDeliverable } from "../src/server/reviews";
import { getProjectStatus } from "../src/server/status";
import { businessTimeZone } from "../src/server/time-zone";
import { listTimeline } from "../src/server/timeline";
import { createVersion, listVersions } from "../src/server/versions";
import { addProject, addStaff, sendToClient, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const today = () => dateIn(businessTimeZone(), new Date());

/** A cover that has been through review and is with the client. */
async function withClient(db: Db) {
  const made = await addProject(db);
  const project = await updateProject(db, made.pm, made.project.id, { pmId: made.pm.id });
  const item = await createDeliverable(db, made.pm, project.id, {
    type: "cover",
    waitingOn: "team",
  });
  await sendToClient(db, item.id, { dueDate: "2026-12-20", clientNextStep: "Reply by the 20th" });
  const am = await addStaff(db, "am");
  const act = (action: string, extra: object = {}, actor: StaffDto = am) =>
    reviewDeliverable(db, actor, item.id, { action, version: 1, ...extra });
  const history = async () => (await listVersions(db, item.id)).at(-1)!.events;
  return { pm: made.pm, am, project, item, act, history };
}

const byEmail = { channel: "email" };
const changes = { ...byEmail, comment: "Bigger title" };

describe("client approval", () => {
  it("records who said so, how and when, and closes the deliverable", () =>
    rolledBack(async (db) => {
      const { am, project, act, history } = await withClient(db);
      const saidAt = "2026-11-30T09:30:00+00:00";
      expect(await act("client_approve", { channel: "call", saidAt })).toMatchObject({
        status: "approved",
        waitingOn: "nobody",
        waitingSince: null,
        dueDate: null,
        clientNextStep: null,
        review: "client_approved",
      });
      expect((await history()).at(-1)).toMatchObject({
        kind: "client_approved",
        actorName: am.name,
        channel: "call",
        saidAt: "2026-11-30T09:30:00.000Z",
      });
      expect(JSON.stringify(await listTimeline(db, project.id))).toContain(
        "Cover v1: Client approved, by phone call on 30 Nov 2026",
      );
    }));

  it("needs to say how, and cannot be in the future", () =>
    rolledBack(async (db) => {
      const { act } = await withClient(db);
      await expect(act("client_approve")).rejects.toThrow(/how the client told you/);
      const saidAt = new Date(Date.now() + 86_400_000).toISOString();
      await expect(act("client_approve", { ...byEmail, saidAt })).rejects.toThrow(/future/);
    }));
});

describe("change requests", () => {
  it("put it back with the team, who start a new version", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await withClient(db);
      await expect(act("client_changes", byEmail)).rejects.toThrow(/what they asked for/);
      expect(await act("client_changes", { ...changes, dueDate: "2027-01-05" })).toMatchObject({
        status: "changes_requested",
        waitingOn: "team",
        waitingSince: today(),
        dueDate: "2027-01-05",
        clientNextStep: null,
        review: "client_changes",
      });
      await expect(act("client_approve", byEmail)).rejects.toThrow(/only while it is with them/);
      expect(await createVersion(db, pm, item.id, {})).toMatchObject({ version: 2, review: null });
    }));

  it("can be recorded for something that was with the client before review existed", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const [old] = await db
        .insert(deliverables)
        .values({ projectId: project.id, type: "cover", status: "with_client", waitingOn: "client" })
        .returning();
      await db.insert(deliverableVersions).values({ deliverableId: old.id, number: 1 });
      await expect(
        reviewDeliverable(db, pm, old.id, { action: "client_changes", version: 1, ...changes }),
      ).resolves.toMatchObject({ status: "changes_requested" });
    }));
});

describe("status and waiting on", () => {
  it.each([
    ["while with the client", null],
    ["once approved", "client_approve"],
  ])("cannot be edited by hand %s", (_, decision) =>
    rolledBack(async (db) => {
      const { pm, item, act } = await withClient(db);
      if (decision) await act(decision, byEmail);
      for (const edit of [{ status: "in_progress" }, { waitingOn: "team" }]) {
        await expect(updateDeliverable(db, pm, item.id, edit)).rejects.toThrow(
          /follows the client's decision/,
        );
      }
      await expect(
        updateDeliverable(db, pm, item.id, { internalNextStep: "Still editable" }),
      ).resolves.toBeTruthy();
    }));

  it("keeps the status after a change request until there is a new version", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await withClient(db);
      await act("client_changes", changes);
      await expect(updateDeliverable(db, pm, item.id, { status: "in_progress" })).rejects.toThrow(
        /start a new version/,
      );
      // Who has the next move can still change, such as waiting for the client's photos.
      await expect(updateDeliverable(db, pm, item.id, { waitingOn: "client" })).resolves.toBeTruthy();
    }));
});

describe("withdrawing a decision", () => {
  it("restores what was there, keeps the mistake, and lets it be recorded again", () =>
    rolledBack(async (db) => {
      const { pm, item, act, history } = await withClient(db);
      const before = await getDeliverable(db, item.id);
      await act("client_approve", byEmail);
      expect(await act("client_withdraw", { comment: "Wrong project" }, pm)).toMatchObject({
        status: "with_client",
        waitingOn: "client",
        dueDate: before.dueDate,
        clientNextStep: "Reply by the 20th",
        waitingSince: before.waitingSince,
        review: "sent",
      });
      await act("client_changes", changes);
      expect((await history()).map((e) => e.kind).slice(-3)).toEqual([
        "client_approved",
        "client_decision_withdrawn",
        "client_changes_requested",
      ]);
    }));

  it("is for the PM or an admin, with a reason, once", () =>
    rolledBack(async (db) => {
      const { pm, act } = await withClient(db);
      await act("client_approve", byEmail);
      await expect(act("client_withdraw", { comment: "x" })).rejects.toThrow(/PM or an admin/);
      await expect(act("client_withdraw", {}, pm)).rejects.toThrow();
      await act("client_withdraw", { comment: "x" }, pm);
      await expect(act("client_withdraw", { comment: "x" }, pm)).rejects.toThrow(
        /no client decision/,
      );
    }));
});

describe("visibility", () => {
  it("shows the outcome in project status, but not what was written about it", () =>
    rolledBack(async (db) => {
      const { project, act } = await withClient(db);
      await act("client_approve", { ...byEmail, comment: "PRIVATE-WORDS" });
      const status = await getProjectStatus(db, project.id);
      expect(status.deliverables).toMatchObject([{ status: "approved" }]);
      expect(JSON.stringify(status)).not.toContain("PRIVATE");
    }));
});
