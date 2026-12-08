// What a voice agent is given. Secrets, prices, claims and internal notes are
// planted all over a project, and none of them may come out.
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { callbackSlots } from "../src/lib/call-slots";
import { PLAN_CATALOG, PLAN_CODES } from "../src/lib/catalog";
import { spokenTitle } from "../src/lib/domain";
import { screenText } from "../src/lib/screen";
import { buildAgentContext } from "../src/server/agent/context";
import { saveBookDetails } from "../src/server/book-details";
import { getCallPrep, saveCallPrep } from "../src/server/call-prep";
import { createDeliverable } from "../src/server/deliverables";
import { approveSpokenPromises, getHandoff, saveHandoff } from "../src/server/handoff";
import { raiseConcern, recordHealth, updateConcern } from "../src/server/health";
import { addPlan, updatePlan } from "../src/server/plans";
import { updateProject } from "../src/server/projects";
import { createTask } from "../src/server/tasks";
import { logInteraction } from "../src/server/timeline";
import { listVersions, updateVersion } from "../src/server/versions";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const NOW = new Date("2026-12-02T12:00:00Z");

/** A project with something that must stay inside in every place text can be typed. */
async function planted(db: Db) {
  const { pm, project } = await addManagedProject(db, "Open Water");
  const otherAm = await addStaff(db, "am", { name: "SECRET-other-manager" });
  await updateProject(db, pm, project.id, {
    amId: pm.id,
    additionalAmIds: [otherAm.id],
    description: "SECRET-project-description",
    tags: ["SECRET-tag"],
    budgetCents: 765_400,
    estimatedHours: 4321.25,
    startDate: "2031-01-02",
    endDate: "2031-08-09",
    genre: "Memoir",
    package: "SECRET-hand-typed-package",
    inclusions: "SECRET-hand-typed-inclusion",
    platforms: "SECRET-hand-typed-platform",
  });
  await addPlan(db, pm, project.id, { planCode: "marketing_gold_12m", agreedPriceCents: 765_400 });
  const cover = await createDeliverable(db, pm, project.id, {
    type: "cover",
    status: "in_progress",
    waitingOn: "team",
    dueDate: "2026-12-20",
    clientNextStep: "Cover concept coming for your approval",
    internalNextStep: "SECRET-internal-next-step",
  });
  const [version] = await listVersions(db, cover.id);
  await updateVersion(db, pm, version.id, {
    note: "SECRET-version-note",
    fileUrl: "https://files.example.com/SECRET-file.pdf",
  });
  await createDeliverable(db, pm, project.id, {
    type: "other",
    name: "Guaranteed bestseller push",
    waitingOn: "team",
    clientNextStep: "Pay the extra $450 to continue",
  });
  await createTask(db, pm, project.id, {
    title: "SECRET-task",
    description: "SECRET-card-description",
    estimatedHours: 1,
    priority: "medium",
  });
  await logInteraction(db, pm, project.id, { kind: "note", summary: "SECRET-internal-note" });
  await logInteraction(db, pm, project.id, {
    kind: "call",
    summary: "Talked through the cover direction.",
    clientSafe: true,
  });
  await logInteraction(db, pm, project.id, {
    kind: "email",
    summary: "Sent the KDP password SECRET-hunter2",
    clientSafe: true,
  });
  await saveHandoff(db, pm, project.id, {
    manuscriptNotes: "SECRET-manuscript-note",
    clientExpectations: "SECRET-expectation",
    promises: [
      "A call every other week",
      "SECRET-uncleared-promise",
      "We guarantee a SECRET-claim",
    ],
    futureRequirements: ["SECRET-future-book"],
  });
  await saveBookDetails(db, pm, project.id, { description: "SECRET-description" });
  await raiseConcern(db, pm, project.id, { summary: "SECRET-concern", severity: "minor" });
  await recordHealth(db, pm, project.id, { rating: "yellow", reason: "SECRET-health-reason" });
  return { pm, project, cover };
}

describe("the view a voice agent gets", () => {
  it("carries nothing that was meant to stay inside", () =>
    rolledBack(async (db) => {
      const { pm, project } = await planted(db);
      const { context } = await buildAgentContext(db, project.id, { now: NOW });
      const said = JSON.stringify(context);

      expect(said).not.toContain("SECRET");
      expect(said).not.toContain(pm.email);
      expect(said).not.toContain("files.example.com");
      expect(said).not.toMatch(/7654|765400|7,654|\$/);
      // Nor the project's own size, dates or tags.
      expect(said).not.toMatch(/4321|2031-|budget|estimated|tags|description/i);
      expect(said).not.toMatch(/guarantee|best[\s-]?seller|news features|password/i);
      for (const note of PLAN_CATALOG.marketing_gold_12m.internalNotes) {
        expect(said).not.toContain(note);
      }
      // No record IDs either: an agent is never given anything to look others up by.
      expect(said).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    }));

  it("says what can safely be said", () =>
    rolledBack(async (db) => {
      const { pm, project } = await planted(db);
      const { context } = await buildAgentContext(db, project.id, { now: NOW });
      expect(context).toMatchObject({
        client: { name: "Test Client" },
        book: { title: "Open Water", genre: "Memoir" },
        // Only the primary account manager is introduced.
        team: { projectManager: pm.name, accountManager: pm.name },
        plans: [{ name: PLAN_CATALOG.marketing_gold_12m.name, included: [] }],
        recentUpdates: [{ summary: "Talked through the cover direction." }],
        promises: [],
        rules: { mayOfferServices: false, needsPerson: false },
      });
      expect(context.deliverables).toContainEqual({
        title: "Cover design",
        status: "In progress",
        nextMove: "team",
        dueDate: "2026-12-20",
        overdue: false,
        clientNextStep: "Cover concept coming for your approval",
      });
    }));

  it("tells staff what was held back and why", () =>
    rolledBack(async (db) => {
      const { project } = await planted(db);
      const { context, withheld } = await buildAgentContext(db, project.id, { now: NOW });
      expect(context.deliverables.map((d) => d.title)).toContain("Other work");
      expect(withheld.map((w) => w.reasons)).toEqual(
        expect.arrayContaining([["claim"], ["price"], ["credential"]]),
      );
      expect(JSON.stringify(withheld)).not.toContain("SECRET");
    }));

  it("gives revision rounds only where a policy is recorded", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await createDeliverable(db, pm, project.id, { type: "cover", waitingOn: "team" });
      const rounds = async () =>
        (await buildAgentContext(db, project.id)).context.deliverables[0].revisionRounds;
      expect(await rounds()).toBeUndefined();
      await updateProject(db, pm, project.id, { revisionPolicy: "limited", revisionRounds: 2 });
      expect(await rounds()).toEqual({ used: 0, allowed: 2, unlimited: false });
    }));

  it("says our late work first, then what waits on the client", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const add = (type: string, waitingOn: string, dueDate: string) =>
        createDeliverable(db, pm, project.id, { type, waitingOn, dueDate, status: "in_progress" });
      await add("formatting", "team", "2026-12-30");
      await add("cover", "client", "2026-12-15");
      await add("editorial_review", "team", "2026-11-20");
      const { context } = await buildAgentContext(db, project.id, { now: NOW });
      expect(context.deliverables.map((d) => [d.nextMove, d.overdue])).toEqual([
        ["team", true],
        ["client", false],
        ["team", false],
      ]);
      // A date already missed is not one to promise.
      expect(context.etas).toEqual({ editorialReview: null, coverConcept: null });
      expect(context.clientActions).toHaveLength(1);
    }));

  it("gives the client’s own date, and only the wording the PM wrote out", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const plan = await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      await updateProject(db, pm, project.id, {
        clientTargetDate: "2027-03-15",
        clientTargetReason: "a school book fair",
      });
      const line = (await getCallPrep(db, pm, project.id)).packageLines.find(
        (l) => screenText(l).length === 0,
      )!;
      await saveCallPrep(db, pm, project.id, {
        packageLines: [line],
        concernLines: ["Wondering about timing"],
        expectationLines: ["Hoping to see it in a local shop"],
        tightDeadline: true,
      });
      await expect(
        saveCallPrep(db, pm, project.id, {
          packageLines: [],
          concernLines: ["We guarantee a bestseller"],
          expectationLines: [],
          tightDeadline: false,
        }),
      ).rejects.toMatchObject({ status: 400 });
      const { context } = await buildAgentContext(db, project.id, { now: NOW });
      expect(context.book.targetDate).toEqual({
        date: "2027-03-15",
        reason: "a school book fair",
        tight: true,
      });
      expect(context.plans).toEqual([
        { name: plan.name, formats: expect.any(Array), included: [line] },
      ]);
      expect(context.hopes).toEqual(["Hoping to see it in a local shop"]);
      expect(context.concernsToRaise).toEqual(["Wondering about timing"]);
      const later = await buildAgentContext(db, project.id, { now: new Date("2027-04-01T12:00:00Z") });
      expect(later.context.book.targetDate).toBeNull();
    }));

  it("offers callback times on working days", () => {
    // A Friday.
    expect(callbackSlots("2026-12-04")).toEqual(["Monday morning", "Tuesday afternoon"]);
    expect(callbackSlots("2026-12-01")).toEqual(["tomorrow morning", "Thursday afternoon"]);
  });

  it("names only approved inclusion lines that this client bought", () =>
    rolledBack(async (db) => {
      const { project } = await planted(db);
      const { context, withheld } = await buildAgentContext(db, project.id, {
        now: NOW,
        approvedWording: {
          marketing_gold_12m: [
            "Monthly sales reports",
            // Approved by mistake: the screen still holds it back.
            "Amazon bestseller campaign and management",
            "A line nobody bought",
          ],
        },
      });
      expect(context.plans[0].included).toEqual(["Monthly sales reports"]);
      expect(withheld.map((w) => w.where)).toContain(
        `What ${PLAN_CATALOG.marketing_gold_12m.name} includes`,
      );
    }));

  it("leaves out cancelled purchases", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const plan = await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      await updatePlan(db, pm, plan.id, { status: "cancelled" });
      expect((await buildAgentContext(db, project.id)).context.plans).toEqual([]);
    }));

  it("asks for a person when the relationship needs one", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const raised = await raiseConcern(db, pm, project.id, {
        summary: "Complaint",
        severity: "major",
      });
      const rules = async () => (await buildAgentContext(db, project.id)).context.rules;
      expect(await rules()).toEqual({ mayOfferServices: false, needsPerson: true });
      await updateConcern(db, pm, raised.concerns[0].id, {
        status: "resolved",
        resolution: "Settled",
      });
      expect(await rules()).toEqual({ mayOfferServices: false, needsPerson: false });
    }));
});

describe("approved plan wording", () => {
  it("is copied from the plan and passes the screen", () => {
    for (const code of PLAN_CODES) {
      const { inclusions, spokenInclusions } = PLAN_CATALOG[code];
      for (const line of spokenInclusions) {
        expect(inclusions).toContain(line);
        expect(screenText(line)).toEqual([]);
      }
    }
  });
});

describe("promises from the sale", () => {
  const promises = ["A call every other week", "Two cover concepts"];

  async function sold(db: Db) {
    const { pm, project } = await addManagedProject(db);
    await saveHandoff(db, pm, project.id, { promises });
    const said = async () => (await buildAgentContext(db, project.id)).context.promises;
    return { pm, project, said };
  }

  it("are repeated only once the PM or an admin clears them", () =>
    rolledBack(async (db) => {
      const { pm, project, said } = await sold(db);
      expect(await said()).toEqual([]);
      const other = await addStaff(db, "am");
      await expect(
        approveSpokenPromises(db, other, project.id, { promises }),
      ).rejects.toMatchObject({ status: 403 });

      await approveSpokenPromises(db, pm, project.id, { promises: [promises[0]] });
      expect(await said()).toEqual([promises[0]]);
      const admin = await addStaff(db, "admin");
      await approveSpokenPromises(db, admin, project.id, { promises: [] });
      expect(await said()).toEqual([]);
    }));

  it("lose their clearance when the handoff changes", () =>
    rolledBack(async (db) => {
      const { pm, project, said } = await sold(db);
      await approveSpokenPromises(db, pm, project.id, { promises });
      await saveHandoff(db, pm, project.id, { clientExpectations: "Something new" });
      expect(await said()).toEqual([]);
      expect((await getHandoff(db, project.id)).spokenPromises).toEqual([]);
    }));

  it("cannot be cleared if they are not recorded, or read like a claim", () =>
    rolledBack(async (db) => {
      const { pm, project } = await sold(db);
      await expect(
        approveSpokenPromises(db, pm, project.id, { promises: ["A promise nobody recorded"] }),
      ).rejects.toMatchObject({ status: 409 });
      await saveHandoff(db, pm, project.id, { promises: ["Guaranteed bestseller"] });
      await expect(
        approveSpokenPromises(db, pm, project.id, { promises: ["Guaranteed bestseller"] }),
      ).rejects.toThrow("guarantee, sales or ranking claim");
    }));
});

describe("how work is named to a client", () => {
  it("says no version until there is a second one", () => {
    const work = { type: "cover", name: null, version: 1 } as const;
    expect(spokenTitle(work)).toBe("Cover design");
    expect(spokenTitle({ ...work, version: 2 })).toBe("Cover design, second version");
    expect(spokenTitle({ ...work, version: 9 })).toBe("Cover design, version 9");
    expect(spokenTitle({ type: "illustrations", name: "Harbor map", version: 1 })).toBe(
      "Illustrations: Harbor map",
    );
    expect(spokenTitle({ type: "other", name: "Author website", version: 1 })).toBe("Author website");
  });
});
