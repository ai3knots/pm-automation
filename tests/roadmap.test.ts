// The roadmap: when each piece of client work could run, and that only the PM's approval dates it.
import { and, eq, isNotNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { agentProposals, briefs, handoffs, projects, tasks } from "../src/db/schema";
import { setDatesTitle } from "../src/lib/handoff";
import { confirmDatesTitle } from "../src/server/form-received";
import type { BriefType } from "../src/lib/intake";
import { planRoadmap, type RoadmapCard, roadmapText } from "../src/lib/roadmap";
import { decideProposal, expireStaleProposals, listProposals } from "../src/server/agent/proposals";
import { setMaster } from "../src/server/ai/autopilot";
import { collectBookTriggers } from "../src/server/ai/harness/triggers";
import type { AnyHarnessTool } from "../src/server/ai/harness/types";
import { projectWriteTools } from "../src/server/ai/harness/write-tools";
import { createTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

// 2026-11-04 is a Wednesday. All times are UTC, which is the business zone here.
const TODAY = "2026-11-04";
const NOW = new Date(`${TODAY}T10:00:00Z`);
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true" };
const TYPES = ["editorial_review", "proofreading", "cover", "formatting", "publishing"] as const;
const FORMS: BriefType[] = ["cover_design", "editing_proofreading", "formatting_publishing"];

const card = (type: RoadmapCard["type"], extra: Partial<RoadmapCard> = {}): RoadmapCard => ({
  id: type,
  title: type,
  type,
  stage: "onboarded",
  startDate: null,
  dueDate: null,
  ...extra,
});
const base = { today: TODAY, cards: TYPES.map((t) => card(t)), formsOut: [], manuscript: "complete_unedited" as const, targetDate: null };
const dates = (plan: ReturnType<typeof planRoadmap>) =>
  Object.fromEntries(plan.items.map((i) => [i.taskId, [i.startDate, i.dueDate]]));

describe("working out the dates", () => {
  it("runs the first three together, keeps a week for changes, then formats and publishes", () => {
    const first = ["2026-11-05", "2026-11-11"];
    expect(dates(planRoadmap(base))).toEqual({
      editorial_review: first,
      proofreading: first,
      cover: first,
      formatting: ["2026-11-19", "2026-11-25"],
      publishing: ["2026-11-26", "2026-12-02"],
    });
  });

  it("dates only the work whose form is in, and says what the rest waits for", () => {
    const plan = planRoadmap({ ...base, formsOut: ["editing_proofreading", "formatting_publishing"] });
    expect(Object.keys(dates(plan))).toEqual(["cover"]);
    expect(plan.waiting.map((w) => w.work)).toEqual(["editorial_review", "proofreading", "formatting", "publishing"]);
    expect(plan.waiting[0].why).toContain("form");
  });

  it("holds formatting while something before it has no date, and starts after what is dated", () => {
    const later = planRoadmap({ ...base, formsOut: ["cover_design"] });
    expect(later.waiting.find((w) => w.work === "formatting")?.why).toContain("cover");
    const dated = planRoadmap({
      ...base,
      cards: [card("cover", { dueDate: "2026-11-20" }), card("proofreading", { stage: "completed" }), card("formatting")],
    });
    expect(dates(dated)).toEqual({ formatting: ["2026-11-30", "2026-12-04"] });
  });

  it("leaves out an unfinished manuscript's work, work on hold, and kinds with no usual time", () => {
    const draft = planRoadmap({ ...base, manuscript: "partial_draft" });
    expect(Object.keys(dates(draft))).toEqual(["cover"]);
    const held = planRoadmap({ ...base, cards: [card("cover", { stage: "on_hold" }), card("illustrations")] });
    expect(held.items).toEqual([]);
    expect(held.waiting.map((w) => w.why)).toEqual(["On hold", expect.stringContaining("No usual time")]);
  });

  it("adds days with their reason, and moves what follows", () => {
    const plan = planRoadmap({ ...base, extra: new Map([["cover", { days: 2, reason: "Two concepts wanted" }]]) });
    expect(dates(plan).cover).toEqual(["2026-11-05", "2026-11-13"]);
    expect(dates(plan).formatting[0]).toBe("2026-11-23");
    expect(roadmapText(plan)).toContain("2 more: Two concepts wanted");
  });

  it("compares the end with the client's date", () => {
    expect(planRoadmap({ ...base, targetDate: "2026-11-30" })).toMatchObject({ late: true, fit: expect.stringContaining("2 working days past") as unknown });
    expect(planRoadmap({ ...base, targetDate: "2027-04-30" })).toMatchObject({ late: false, fit: expect.stringContaining("before the client's date") as unknown });
    const partly = planRoadmap({ ...base, targetDate: "2027-04-30", formsOut: ["formatting_publishing"] });
    expect(partly.fit).toContain("only known once everything has a date");
  });
});

const rolledBack = setupTestDb();
let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

async function setUp(db: Db, status: "submitted" | "confirmed" = "confirmed") {
  const made = await addManagedProject(db);
  const admin = await addStaff(db, "admin");
  await setMaster(db, admin, { enabled: true });
  const { pm, project } = made;
  await db.insert(handoffs).values({
    projectId: project.id,
    status,
    manuscriptStatus: "complete_unedited",
    manuscriptWordCount: 72000,
    ...(status === "confirmed" ? { confirmedById: pm.id, confirmedAt: NOW } : {}),
  });
  for (const type of TYPES) await addClientWork(db, pm, project.id, { type });
  await db.insert(briefs).values(FORMS.map((type) => ({ projectId: project.id, type, status: "sent" as const })));
  const setDates = await createTask(db, pm, project.id, {
    title: setDatesTitle(project.bookTitle),
    estimatedHours: 0.25,
    priority: "high",
    ownerId: pm.id,
  });
  const formIn = (...types: BriefType[]) =>
    Promise.all(
      types.map((type) =>
        db.update(briefs).set({ status: "submitted" }).where(and(eq(briefs.projectId, project.id), eq(briefs.type, type))),
      ),
    );
  const ready = async () => (await collectBookTriggers(db, project.id, { since: NOW, now: NOW, env: ENV })).roadmap;
  const use = (name: string, args: object) => {
    const tool = projectWriteTools({ projectId: project.id, pmId: pm.id, amId: null }).find((t) => t.name === name) as AnyHarnessTool;
    return tool.execute(
      { db, runId: "00000000-0000-4000-8000-000000000000", agent: "client_agent", projectId: project.id, stepIndex: 0, now: NOW, env: ENV },
      tool.schema.parse(args),
    );
  };
  const work = async () =>
    Object.fromEntries(
      (await db.select().from(tasks).where(and(eq(tasks.projectId, project.id), isNotNull(tasks.clientType)))).map((t) => [t.clientType!, t]),
    );
  const drafts = () => db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
  return { ...made, setDates, formIn, ready, use, work, drafts };
}

describe("drafting and approving it", () => {
  it("waits for the handoff and the forms, then dates nothing until the PM approves", () =>
    rolledBack(async (db) => {
      const { pm, project, setDates, formIn, ready, use, work, drafts } = await setUp(db, "submitted");
      await formIn(...FORMS);
      expect(await ready()).toBeNull();
      expect(await use("draft_roadmap", { extra: [] })).toMatchObject({ ok: false, verdict: "drop" });
      await db.update(handoffs).set({ status: "confirmed", confirmedById: pm.id, confirmedAt: NOW }).where(eq(handoffs.projectId, project.id));
      await db.update(projects).set({ clientTargetDate: "2027-04-30" }).where(eq(projects.id, project.id));

      expect((await ready())?.cards).toHaveLength(5);
      const cover = (await work()).cover;
      const made = await use("draft_roadmap", { extra: [{ cardId: cover.id, days: 2, reason: "Two concepts wanted" }] });
      expect(made).toMatchObject({ ok: true, verdict: "queue" });
      expect(Object.values(await work()).every((t) => t.dueDate === null)).toBe(true);
      // Already with the PM: it is not asked for, or made, again.
      expect(await ready()).toBeNull();
      expect(await use("draft_roadmap", { extra: [] })).toMatchObject({ ok: false });

      const [draft] = await drafts();
      const [shown] = await listProposals(db, pm, eq(agentProposals.id, draft.id));
      expect(shown).toMatchObject({ kind: "roadmap", canDecide: true, caution: expect.stringContaining("72,000 words") as unknown });
      expect(shown.proposed).toContain("Two concepts wanted");
      expect(shown.editable).toHaveLength(10);

      const edit = (key: string, value: string) => decideProposal(db, pm, draft.id, { decision: "approve", edits: { [key]: value } });
      await expect(edit(`e:${cover.id}`, "2026-11-01")).rejects.toThrow("would end before it starts");
      await edit(`e:${cover.id}`, "2026-11-16");
      const after = await work();
      expect(after.cover).toMatchObject({ startDate: "2026-11-05", dueDate: "2026-11-16" });
      expect(Object.values(after).every((t) => t.startDate && t.dueDate)).toBe(true);
      const [done] = await db.select().from(tasks).where(eq(tasks.id, setDates.id));
      expect(done.stage).toBe("completed");
    }));

  it("takes in the next form with a new draft, and keeps a date set by hand", () =>
    rolledBack(async (db) => {
      const { pm, project, setDates, formIn, ready, use, work, drafts } = await setUp(db);
      expect(await ready()).toBeNull();
      await formIn("cover_design");
      expect((await ready())?.cards.map((c) => c.title)).toEqual(["Cover"]);
      await use("draft_roadmap", { extra: [] });
      await formIn("editing_proofreading");
      expect((await ready())?.cards).toHaveLength(3);
      await use("draft_roadmap", { extra: [] });
      const waiting = (await drafts()).filter((p) => p.status === "pending");
      expect(waiting).toHaveLength(1);
      // Cards from before the roadmap: the ones it settles close with it.
      const older = async (type: BriefType) =>
        (await createTask(db, pm, project.id, { title: confirmDatesTitle(type, project.bookTitle), estimatedHours: 0.25, priority: "high", ownerId: pm.id })).id;
      const [settled, unsettled] = [await older("editing_proofreading"), await older("formatting_publishing")];

      const cover = (await work()).cover;
      await db.update(tasks).set({ dueDate: "2026-12-01" }).where(eq(tasks.id, cover.id));
      const decided = await decideProposal(db, pm, waiting[0].id, { decision: "approve" });
      expect(decided).toMatchObject({ status: "approved", note: "Left as they were: Cover" });
      const after = await work();
      expect(after.cover.dueDate).toBe("2026-12-01");
      expect(after.editorial_review.dueDate).toBe("2026-11-11");
      // Two pieces still have no date, so the PM's card stays open.
      const [open] = await db.select().from(tasks).where(eq(tasks.id, setDates.id));
      expect(open.stage).not.toBe("completed");
      const stageOf = async (id: string) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0].stage;
      expect(await stageOf(settled)).toBe("completed");
      expect(await stageOf(unsettled)).not.toBe("completed");
    }));

  it("is not made again once turned down, and is withdrawn when the cards were dated by hand", () =>
    rolledBack(async (db) => {
      const { pm, formIn, ready, use, work, drafts } = await setUp(db);
      await formIn("cover_design");
      await use("draft_roadmap", { extra: [] });
      await decideProposal(db, pm, (await drafts())[0].id, { decision: "reject", reason: "The designer is away" });
      expect(await ready()).toBeNull();

      await formIn("editing_proofreading");
      await use("draft_roadmap", { extra: [] });
      for (const { id } of Object.values(await work())) await db.update(tasks).set({ dueDate: "2026-12-01" }).where(eq(tasks.id, id));
      expect(await expireStaleProposals(db, NOW)).toBe(1);
    }));

  it("is the only way the agent gives client work its first dates", () =>
    rolledBack(async (db) => {
      const { use, work } = await setUp(db);
      const cover = (await work()).cover;
      const change = { cardId: cover.id, rationale: "Ready", evidence: [] };
      expect(await use("update_card", { ...change, startDate: "2026-11-05" })).toMatchObject({ ok: false, verdict: "drop" });
      expect(await use("update_card", { ...change, dueDate: "2026-11-12" })).toMatchObject({ ok: false, verdict: "drop" });
    }));
});
