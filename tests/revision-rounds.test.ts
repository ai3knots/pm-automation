// Step 3.4: revision rounds, allowances, requested changes, complimentary work.
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { type ClientWorkType, COVER_CHECKS, type StaffDto } from "../src/lib/domain";
import { getClientWork } from "../src/server/client-tasks";
import { getMyWork } from "../src/server/my-work";
import { addPlan, updatePlan } from "../src/server/plans";
import { updateProject } from "../src/server/projects";
import { reviewClientWork } from "../src/server/reviews";
import {
  addRevisionItem,
  approveComplimentary,
  getRevisions,
  updateRevisionItem,
  withdrawComplimentary,
} from "../src/server/revision-work";
import { allowanceFor } from "../src/server/round-state";
import { getProjectStatus } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { createVersion } from "../src/server/versions";
import { updateTask } from "../src/server/tasks";
import { addProject, addStaff, sendToClient, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const checks = Object.fromEntries(COVER_CHECKS.map((c) => [c.key, true]));

/** A project with a PM and an AM, a number of rounds typed in, and one cover. */
async function setUp(db: Db, rounds: number | null = 1, type: ClientWorkType = "cover") {
  const made = await addProject(db);
  const am = await addStaff(db, "am");
  const project = await updateProject(db, made.pm, made.project.id, {
    pmId: made.pm.id,
    amId: am.id,
    ...(rounds === null ? {} : { revisionRounds: rounds }),
  });
  const item = await addClientWork(db, made.pm, project.id, { type });
  const act = async (values: object, actor: StaffDto = made.pm) => {
    const { version } = await getClientWork(db, item.id);
    return reviewClientWork(db, actor, item.id, { version, ...values });
  };
  /** The client asks for changes, then the team starts and sends the next version. */
  const askForChanges = async (comment = "Change it") => {
    if ((await getClientWork(db, item.id)).status !== "with_client") await sendToClient(db, item.id);
    await act({ action: "client_changes", channel: "email", comment });
    await createVersion(db, made.pm, item.id, {});
  };
  const revisions = (actor: StaffDto = am) => getRevisions(db, actor, item.id);
  return { pm: made.pm, am, project, item, act, askForChanges, revisions };
}

describe("counting rounds", () => {
  it("counts one per client response, across versions", () =>
    rolledBack(async (db) => {
      const { askForChanges, revisions } = await setUp(db, 3);
      await askForChanges("Bigger title\n\nWarmer colours");
      await askForChanges();
      const { summary, rounds } = await revisions();
      expect(summary).toMatchObject({ used: 2, allowed: 3, over: 0, source: "entered by hand" });
      expect(rounds.map((r) => [r.round, r.versionNumber, r.items.length])).toEqual([
        [1, 1, 2],
        [2, 2, 1],
      ]);
    }));

  it("does not count internal returns or withdrawn requests", () =>
    rolledBack(async (db) => {
      const { pm, item, act, revisions } = await setUp(db);
      await act({ action: "submit" });
      await act({ action: "return", comment: "Fix it" });
      await createVersion(db, pm, item.id, {});
      await sendToClient(db, item.id);
      await act({ action: "client_changes", channel: "email", comment: "Recorded by mistake" });
      await act({ action: "client_withdraw", comment: "Wrong book" });
      expect(await revisions()).toMatchObject({ summary: { used: 0 }, rounds: [] });
    }));

  it("flags a round beyond the allowance without refusing it", () =>
    rolledBack(async (db) => {
      const { pm, am, project, askForChanges, revisions } = await setUp(db, 1);
      await askForChanges();
      expect((await revisions()).summary.over).toBe(0);
      await askForChanges();
      const { summary, rounds } = await revisions();
      expect(summary).toMatchObject({ used: 2, allowed: 1, over: 1 });
      expect(rounds.map((r) => r.beyondAllowance)).toEqual([false, true]);
      for (const staff of [pm, am, await addStaff(db, "admin")]) {
        const flagged = (await getMyWork(db, staff)).overAllowance;
        expect(flagged.filter((o) => o.projectId === project.id)).toHaveLength(1);
      }
      const other = await addStaff(db, "pm");
      expect((await getMyWork(db, other)).overAllowance).toEqual([]);
    }));

  it.each([
    ["unlimited", { revisionPolicy: "unlimited" }],
    ["not confirmed", { revisionPolicy: null }],
  ])("flags nothing when the allowance is %s", (_, rule) =>
    rolledBack(async (db) => {
      const { pm, project, askForChanges, revisions } = await setUp(db, null);
      await updateProject(db, pm, project.id, rule);
      await askForChanges();
      expect((await revisions()).summary).toMatchObject({ used: 1, over: 0, allowed: null });
    }),
  );
});

describe("which allowance applies", () => {
  const plan = (id: string, category: string, rounds: number | "unlimited" | null, extra = {}) => ({
    id,
    name: id,
    category: category as "publishing",
    status: "active" as const,
    revisionPolicy:
      rounds === null ? null : rounds === "unlimited" ? ("unlimited" as const) : ("limited" as const),
    revisionRounds: typeof rounds === "number" ? rounds : null,
    ...extra,
  });
  const byHand = { revisionPolicy: "limited" as const, revisionRounds: 9 };

  it.each([
    ["the chosen purchase", [plan("a", "publishing", "unlimited"), plan("b", "marketing", 2)], "b", { allowed: 2, source: "b" }],
    ["the publishing plan", [plan("a", "publishing", 3), plan("b", "marketing", 2)], null, { allowed: 3 }],
    ["the ghostwriting plan", [plan("g", "ghostwriting", "unlimited")], null, { policy: "unlimited" }],
    ["nothing for marketing alone", [plan("m", "marketing", 2)], null, { policy: null }],
    ["nothing when plans disagree", [plan("a", "publishing", 3), plan("b", "publishing", 5)], null, { policy: null }],
    ["the hand-typed rule with no purchases", [], null, { allowed: 9, source: "entered by hand" }],
    ["not a cancelled choice", [plan("a", "publishing", 3), plan("b", "publishing", 5, { status: "cancelled" })], "b", { allowed: 3 }],
  ])("is %s", (_, plans, chosen, expected) => {
    expect(allowanceFor(plans, byHand, chosen)).toMatchObject(expected);
  });

  it("lets work point to a purchase on its own project only", () =>
    rolledBack(async (db) => {
      const { pm, project, item } = await setUp(db);
      const elsewhere = await addProject(db);
      const other = await addPlan(db, elsewhere.pm, elsewhere.project.id, {
        planCode: "publishing_global",
      });
      await expect(updateTask(db, pm, item.id, { planId: other.id })).rejects.toThrow(
        /not a current purchase/,
      );
      const bought = await addPlan(db, pm, project.id, { planCode: "marketing_starter" });
      await updatePlan(db, pm, bought.id, { revisionRounds: 4 });
      await updateTask(db, pm, item.id, { planId: bought.id });
      expect(await getClientWork(db, item.id)).toMatchObject({
        rounds: { allowed: 4, source: bought.name },
      });
      expect(JSON.stringify(await listTimeline(db, project.id))).toContain(
        `Covered by purchase changed from none to ${bought.name}`,
      );
    }));
});

describe("requested changes", () => {
  it("can be added to and ticked off, keeping the client's words off the timeline", () =>
    rolledBack(async (db) => {
      const { pm, project, askForChanges, revisions } = await setUp(db);
      await askForChanges("CLIENT-WORDS");
      const [round] = (await revisions()).rounds;
      await addRevisionItem(db, pm, round.eventId, { description: "MORE-WORDS" });
      await updateRevisionItem(db, pm, round.items[0].id, { status: "done" });
      const after = await revisions();
      expect(after.summary.used).toBe(1);
      expect(after.rounds[0].items.map((i) => i.status)).toEqual(["done", "open"]);
      const timeline = JSON.stringify(await listTimeline(db, project.id));
      expect(timeline).toContain("a requested change in revision round 1 marked done");
      expect(timeline).not.toMatch(/CLIENT-WORDS|MORE-WORDS/);
    }));
});

describe("complimentary work", () => {
  it("is approved by the AM or an admin, with a note, and clears the flag", () =>
    rolledBack(async (db) => {
      const { pm, am, item, askForChanges, revisions } = await setUp(db, 0);
      await askForChanges();
      const [round] = (await revisions()).rounds;
      const approve = (actor: StaffDto, values: object) =>
        approveComplimentary(db, actor, item.id, values);
      const values = { roundEventId: round.eventId, note: "Goodwill" };
      await expect(approve(pm, values)).rejects.toThrow(/AM or an admin/);
      await expect(approve(am, { roundEventId: round.eventId })).rejects.toThrow(/no charge/);
      await approve(am, values);
      await expect(approve(am, values)).rejects.toThrow(/already complimentary/);
      let now = await revisions();
      expect(now.summary).toMatchObject({ used: 1, over: 0 });
      expect(now.rounds[0].complimentary).toMatchObject({ note: "Goodwill", approvedBy: am.name });

      const { id } = now.rounds[0].complimentary!;
      await withdrawComplimentary(db, am, id, { note: "Mistake" });
      await expect(withdrawComplimentary(db, am, id, { note: "Again" })).rejects.toThrow(
        /already been withdrawn/,
      );
      now = await revisions();
      expect(now.summary.over).toBe(1);
      expect(now.rounds[0].complimentary).toBeNull();
    }));

  it("can be recorded without a round", () =>
    rolledBack(async (db) => {
      const { am, item, revisions } = await setUp(db);
      await approveComplimentary(db, am, item.id, { note: "Extra bookmark design" });
      expect((await revisions()).otherComplimentary).toMatchObject([
        { note: "Extra bookmark design" },
      ]);
    }));

  it.each([
    ["updated", "update complimentary_events set note = 'x'"],
    ["deleted", "delete from complimentary_events"],
  ])("is never %s", (_, statement) =>
    rolledBack(async (db) => {
      const { am, item } = await setUp(db);
      await approveComplimentary(db, am, item.id, { note: "n" });
      const error = await db.execute(statement).then(
        () => null,
        (e: Error) => e,
      );
      expect(String(error?.cause)).toMatch(/append-only/);
    }),
  );
});

describe("editorial revision path", () => {
  it("is chosen only on an editorial review the client has received", () =>
    rolledBack(async (db) => {
      const { pm, project, item, revisions } = await setUp(db, 1, "editorial_review");
      const choose = async (revisionPath: string, id = item.id) => {
        await updateTask(db, pm, id, { revisionPath });
        return getClientWork(db, id);
      };
      await expect(choose("team_assisted")).rejects.toThrow(/after receiving/);
      await sendToClient(db, item.id);
      expect((await revisions()).canChoosePath).toBe(true);
      expect(await choose("team_assisted")).toMatchObject({ revisionPath: "team_assisted" });
      expect(JSON.stringify(await listTimeline(db, project.id))).toContain(
        "Revision path changed from none to Team-assisted revisions",
      );
      const cover = await addClientWork(db, pm, project.id, { type: "cover" });
      await expect(choose("author", cover.id)).rejects.toThrow(/Only an editorial review/);
    }));
});

describe("project status", () => {
  it("carries no rounds, requested changes or complimentary notes", () =>
    rolledBack(async (db) => {
      const { am, project, item, askForChanges } = await setUp(db, 0);
      await askForChanges("PRIVATE-CHANGE");
      await approveComplimentary(db, am, item.id, { note: "PRIVATE-NOTE" });
      const status = await getProjectStatus(db, project.id);
      expect(status.deliverables[0]).not.toHaveProperty("rounds");
      expect(JSON.stringify(status)).not.toMatch(/PRIVATE|complimentary/i);
    }));
});

describe("approving after the checks", () => {
  it("still needs the cover checks on each new version", () =>
    rolledBack(async (db) => {
      const { act, askForChanges } = await setUp(db);
      await askForChanges();
      await act({ action: "submit" });
      await expect(act({ action: "approve" })).rejects.toThrow(/six cover checks/);
      await expect(act({ action: "approve", checks })).resolves.toBeTruthy();
    }));
});
