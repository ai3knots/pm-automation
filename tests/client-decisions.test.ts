// Step 3.3: what the client decided, recorded by staff.
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { dateIn } from "../src/lib/dates";
import type { StaffDto } from "../src/lib/domain";
import { getClientWork } from "../src/server/client-tasks";
import { updateProject } from "../src/server/projects";
import { reviewClientWork } from "../src/server/reviews";
import { getProjectStatus } from "../src/server/status";
import { businessTimeZone } from "../src/server/time-zone";
import { listTimeline } from "../src/server/timeline";
import { createVersion, listVersions } from "../src/server/versions";
import { updateTask } from "../src/server/tasks";
import { addProject, addStaff, sendToClient, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const today = () => dateIn(businessTimeZone(), new Date());

/** A cover that has been through review and is with the client. */
async function withClient(db: Db) {
  const made = await addProject(db);
  const project = await updateProject(db, made.pm, made.project.id, { pmId: made.pm.id });
  const item = await addClientWork(db, made.pm, project.id, {
    type: "cover",
  });
  await sendToClient(db, item.id, { dueDate: "2026-12-20", clientNextStep: "Reply by the 20th" });
  const am = await addStaff(db, "am");
  const act = (action: string, extra: object = {}, actor: StaffDto = am) =>
    reviewClientWork(db, actor, item.id, { action, version: 1, ...extra });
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

  it("cannot be recorded while we only wait for something and nothing was sent", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const waiting = await addClientWork(db, pm, project.id, {
        type: "cover",
        stage: "waiting",
      });
      expect(waiting).toMatchObject({ status: "in_progress", waitingOn: "client" });
      await expect(
        reviewClientWork(db, pm, waiting.id, { action: "client_changes", version: 1, ...changes }),
      ).rejects.toThrow(/only while it is with them/);
    }));
});

describe("moving the card by hand", () => {
  it.each([
    ["while with the client", null],
    ["once approved", "client_approve"],
  ])("is not possible %s", (_, decision) =>
    rolledBack(async (db) => {
      const { pm, item, act } = await withClient(db);
      if (decision) await act(decision, byEmail);
      for (const stage of ["todo", "in_progress", "review", "on_hold"]) {
        if (stage === "on_hold" && !decision) continue;
        await expect(updateTask(db, pm, item.id, { stage })).rejects.toMatchObject({ status: 409 });
      }
      await expect(
        updateTask(db, pm, item.id, { description: "Still editable" }),
      ).resolves.toBeTruthy();
    }));

  it("cannot go back to review after a change request until there is a new version", () =>
    rolledBack(async (db) => {
      const { pm, item, act } = await withClient(db);
      await act("client_changes", changes);
      await expect(updateTask(db, pm, item.id, { stage: "review" })).rejects.toThrow(
        /Start a new version/,
      );
      // It can still wait on them, such as for photos they promised.
      await expect(
        updateTask(db, pm, item.id, { stage: "waiting", clientNextStep: "Send your photo" }),
      ).resolves.toBeTruthy();
    }));
});

describe("withdrawing a decision", () => {
  it("restores what was there, keeps the mistake, and lets it be recorded again", () =>
    rolledBack(async (db) => {
      const { pm, item, act, history } = await withClient(db);
      const before = await getClientWork(db, item.id);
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
