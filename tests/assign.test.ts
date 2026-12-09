// Smart assignment: the code makes the short list, the AI ranks it, the gate decides.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { agentProposals, aiActions, projectMembers, tasks, timelineEntries } from "../src/db/schema";
import { decideProposal } from "../src/server/agent/proposals";
import { undoAiAction } from "../src/server/ai/actions";
import { ASSIGNMENT_PROMPT, assignProject } from "../src/server/ai/assign";
import { setHandsOff, setMaster, setMode } from "../src/server/ai/autopilot";
import type { AiProvider, AiRequest } from "../src/server/ai/provider";
import { updateProject } from "../src/server/projects";
import { createTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const NOW = new Date("2026-11-04T10:00:00Z");
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true" };
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

type Choice = { cardId: string; staffId: string };
const choose = (choices: Choice[]) => {
  const asked: AiRequest[] = [];
  const provider: AiProvider = {
    async generate(request) {
      asked.push(request);
      const body = choices.map((c) => ({ ...c, rationale: "Lightest load and knows the genre.", evidence: ["team load"] }));
      return { text: JSON.stringify({ choices: body }), inputTokens: 10, outputTokens: 5 };
    },
  };
  return { provider, asked };
};

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  const admin = await addStaff(db, "admin");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await setMaster(db, admin, { enabled: true });
  const busy = await addStaff(db, "employee", { department: "editing", name: "Busy Editor" });
  const free = await addStaff(db, "employee", { department: "editing", name: "Free Editor" });
  const designer = await addStaff(db, "employee", { department: "cover_design", name: "Designer" });
  await createTask(db, made.pm, made.project.id, {
    title: "Other work",
    estimatedHours: 20,
    priority: "medium",
    ownerId: busy.id,
  });
  return { ...made, am, admin, busy, free, designer };
}

const run = (db: Db, provider: AiProvider, projectId: string, env: Record<string, string | undefined> = ENV) =>
  assignProject(db, provider, CONFIG, projectId, { now: NOW, env });
const ownerOf = async (db: Db, id: string) => (await db.select().from(tasks).where(eq(tasks.id, id)))[0].assigneeId;

describe("choosing an owner for routine work that has not started", () => {
  it("gives it to the person chosen from the short list, tells the timeline, and can be undone", () =>
    rolledBack(async (db) => {
      const { project, pm, free, designer } = await setUp(db);
      const work = await addClientWork(db, pm, project.id, { type: "proofreading" });
      const { provider, asked } = choose([{ cardId: work.id, staffId: free.id }]);

      expect(await run(db, provider, project.id)).toMatchObject({ status: "done", notes: ["gave a card to someone"] });
      expect(await ownerOf(db, work.id)).toBe(free.id);
      expect(await db.select().from(projectMembers).where(eq(projectMembers.staffId, free.id))).toHaveLength(1);
      const entry = (await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, work.id))).find(
        (e) => e.recordedByType === "ai",
      );
      expect(entry?.summary).toContain("given to Free Editor by the AI assistant");

      // Only the right department was offered, with the load facts, and the prompt forbids obeying the book's text.
      expect(asked[0].system).toBe(ASSIGNMENT_PROMPT);
      expect(asked[0].input).toContain("Free Editor");
      expect(asked[0].input).toContain("Busy Editor");
      expect(asked[0].input).not.toContain(designer.name);

      const [action] = await db.select().from(aiActions).where(eq(aiActions.projectId, project.id));
      expect(action).toMatchObject({ kind: "assignment", decision: "executed" });
      await undoAiAction(db, pm, action.id);
      expect(await ownerOf(db, work.id)).toBe(pm.id);

      // The same cards are not read again.
      expect(await run(db, provider, project.id)).toMatchObject({ status: "skipped", reason: "already handled" });
    }));

  it("refuses anyone not on the list: another department, the PM, or someone with no room", () =>
    rolledBack(async (db) => {
      const { project, pm, designer, am } = await setUp(db);
      const full = await addStaff(db, "employee", { department: "editing", name: "Full Editor" });
      await createTask(db, pm, project.id, { title: "Huge job", estimatedHours: 60, priority: "low", ownerId: full.id });
      const work = await addClientWork(db, pm, project.id, { type: "proofreading" });

      for (const staffId of [designer.id, am.id, full.id, "00000000-0000-4000-8000-000000000000"]) {
        await run(db, choose([{ cardId: work.id, staffId }]).provider, project.id);
        expect(await ownerOf(db, work.id)).toBe(pm.id);
      }
      const actions = await db.select().from(aiActions).where(eq(aiActions.projectId, project.id));
      expect(actions.every((a) => a.decision === "dropped")).toBe(true);
    }));

  it("suggests an owner instead for work that is not routine, and approving it makes the change", () =>
    rolledBack(async (db) => {
      const { project, pm, free } = await setUp(db);
      const work = await addClientWork(db, pm, project.id, { type: "editorial_review" });
      await run(db, choose([{ cardId: work.id, staffId: free.id }]).provider, project.id);

      expect(await ownerOf(db, work.id)).toBe(pm.id);
      const [proposal] = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(proposal.payload).toMatchObject({ kind: "card_change", taskId: work.id, changes: { ownerId: free.id, ownerName: "Free Editor" } });

      await decideProposal(db, pm, proposal.id, { decision: "approve" });
      expect(await ownerOf(db, work.id)).toBe(free.id);
    }));

  it("leaves work that has started, or that a person already has, alone", () =>
    rolledBack(async (db) => {
      const { project, pm, free, busy } = await setUp(db);
      const started = await addClientWork(db, pm, project.id, { type: "proofreading", stage: "in_progress" });
      const owned = await addClientWork(db, pm, project.id, { type: "formatting", ownerId: busy.id });
      expect(await run(db, choose([{ cardId: started.id, staffId: free.id }]).provider, project.id)).toMatchObject({
        status: "skipped",
        reason: "nothing to assign",
      });
      expect(await ownerOf(db, started.id)).toBe(pm.id);
      expect(await ownerOf(db, owned.id)).toBe(busy.id);
    }));

  it("moves work off someone overloaded only to someone clearly lighter", () =>
    rolledBack(async (db) => {
      const { project, pm, busy, free } = await setUp(db);
      await createTask(db, pm, project.id, { title: "Mountain", estimatedHours: 50, priority: "low", ownerId: busy.id });
      const work = await addClientWork(db, pm, project.id, { type: "proofreading", ownerId: busy.id });
      // Busy has 70 hours and Free has none: the card may move.
      await run(db, choose([{ cardId: work.id, staffId: free.id }]).provider, project.id);
      expect(await ownerOf(db, work.id)).toBe(free.id);
    }));

  it("is left alone for books marked hands off, and waits when assignment is set to suggest", () =>
    rolledBack(async (db) => {
      const { project, pm, designer, admin } = await setUp(db);
      const work = await addClientWork(db, pm, project.id, { type: "cover" });
      const choice = choose([{ cardId: work.id, staffId: designer.id }]);
      await setHandsOff(db, admin, project.id, { handsOff: true });
      expect(await run(db, choice.provider, project.id)).toMatchObject({ status: "skipped", reason: "hands off" });
      await setHandsOff(db, admin, project.id, { handsOff: false });
      await setMode(db, admin, "assignment", { mode: "suggest" });
      await run(db, choice.provider, project.id);
      expect(await ownerOf(db, work.id)).toBe(pm.id);
      expect(await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id))).toHaveLength(1);
    }));
});
