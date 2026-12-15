// The AI reading of a handoff and briefs, against a fake model that answers from a fixture.
// Nothing here touches the network.
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { agentProposals, aiRuns, tasks } from "../src/db/schema";
import { buildAnalysisInput } from "../src/server/ai/analysis-input";
import { analyseProject, suggestionKey } from "../src/server/ai/analyse";
import { type AiProvider, type AiRequest, AiError } from "../src/server/ai/provider";
import { addClientWork } from "../scripts/client-work";
import { decideProposal } from "../src/server/agent/proposals";
import { saveBrief } from "../src/server/briefs";
import { listComments } from "../src/server/comments";
import { saveHandoff } from "../src/server/handoff";
import { addPlan } from "../src/server/plans";
import { updateProject } from "../src/server/projects";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };
const NOW = new Date("2026-11-02T10:00:00Z");

const answer = {
  summary: "Manuscript is partly written and a launch date is set.",
  flags: [
    {
      kind: "scope_mismatch",
      title: "Audiobook promised",
      detail: "The handoff promises an audiobook, which the plan does not include.",
      evidence: ["Handoff: promises"],
      severity: "high",
    },
  ],
  suggestedTasks: [
    {
      title: "Ask for the missing chapters",
      description: "Three chapters are not in the manuscript.",
      reason: "The handoff says the draft is partial.",
      evidence: ["Handoff: manuscript notes"],
      priority: "medium",
    },
  ],
};

/** A model that answers with a fixture and remembers what it was asked. */
function fake(reply: unknown | (() => never) = answer) {
  const asked: AiRequest[] = [];
  const provider: AiProvider = {
    async generate(request) {
      asked.push(request);
      if (typeof reply === "function") (reply as () => never)();
      return { text: JSON.stringify(reply), inputTokens: 100, outputTokens: 50 };
    },
  };
  return { provider, asked };
}

async function setUp(db: Parameters<typeof addManagedProject>[0]) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await addPlan(db, made.pm, made.project.id, { planCode: "publishing_kickstarter" });
  await saveHandoff(db, made.pm, made.project.id, {
    manuscriptStatus: "partial_draft",
    manuscriptNotes: "Three chapters still to write.",
    promises: ["An audiobook edition", "Launch by 1 March"],
  });
  return { ...made, am };
}

const proposalsOf = (db: Parameters<typeof setUp>[0], projectId: string) =>
  db.select().from(agentProposals).where(eq(agentProposals.projectId, projectId));

describe("reading a handoff", () => {
  it("makes a flag and a card suggestion in the inbox, from the CRM, and nothing else", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const before = await db.select().from(tasks).where(eq(tasks.projectId, project.id));
      const { provider, asked } = fake();

      const outcome = await analyseProject(db, provider, CONFIG, project.id, { now: NOW });
      expect(outcome).toMatchObject({ status: "done", suggestions: 2 });
      expect(asked).toHaveLength(1);
      expect(asked[0].model).toBe("test-pro");

      const made = await proposalsOf(db, project.id);
      expect(made.map((p) => p.payload.kind).sort()).toEqual(["scope_flag", "task_suggestion"]);
      expect(made.every((p) => p.source === "system" && p.sessionId === null)).toBe(true);
      expect(made.every((p) => p.status === "pending")).toBe(true);
      // The AI added no card by itself.
      expect(await db.select().from(tasks).where(eq(tasks.projectId, project.id))).toHaveLength(
        before.length,
      );

      const [run] = await db.select().from(aiRuns).where(eq(aiRuns.projectId, project.id));
      expect(run).toMatchObject({ job: "analysis", suggestions: 2, error: null, inputTokens: 100 });
      void pm;
    }));

  it("does not read the same facts twice, but does read them again when they change", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const { provider, asked } = fake();
      await analyseProject(db, provider, CONFIG, project.id, { now: NOW });

      expect(await analyseProject(db, provider, CONFIG, project.id, { now: NOW })).toEqual({
        status: "skipped",
        reason: "unchanged",
      });
      expect(asked).toHaveLength(1);

      await saveHandoff(db, pm, project.id, { manuscriptNotes: "Five chapters still to write." });
      const again = await analyseProject(db, provider, CONFIG, project.id, { now: NOW });
      expect(again).toMatchObject({ status: "done", suggestions: 0 });
      expect(asked).toHaveLength(2);
    }));

  it("does not make a suggestion again once a person has dismissed it", () =>
    rolledBack(async (db) => {
      const { am, pm, project } = await setUp(db);
      const { provider } = fake();
      await analyseProject(db, provider, CONFIG, project.id, { now: NOW });
      const [flag] = (await proposalsOf(db, project.id)).filter((p) => p.payload.kind === "scope_flag");
      await decideProposal(db, am, flag.id, { decision: "reject" });

      await saveHandoff(db, pm, project.id, { clientExpectations: "A launch party." });
      const again = await analyseProject(db, provider, CONFIG, project.id, { now: NOW });
      expect(again).toMatchObject({ status: "done", suggestions: 0 });
      expect(await proposalsOf(db, project.id)).toHaveLength(2);
    }));

  it("turns an approved suggestion into an internal card for the PM, never client work", () =>
    rolledBack(async (db) => {
      const { am, pm, project } = await setUp(db);
      await analyseProject(db, fake().provider, CONFIG, project.id, { now: NOW });
      const made = await proposalsOf(db, project.id);

      for (const proposal of made) await decideProposal(db, am, proposal.id, { decision: "approve" });

      const cards = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.projectId, project.id)));
      const flagCard = cards.find((t) => t.title === "Confirm with sales: Audiobook promised")!;
      const taskCard = cards.find((t) => t.title === "Ask for the missing chapters")!;
      for (const card of [flagCard, taskCard]) {
        expect(card.clientType).toBeNull();
        expect(card.assigneeId).toBe(pm.id);
      }
      expect(flagCard.description).toContain("Handoff: promises");
      expect(flagCard.priority).toBe("high");
    }));

  it("sends nothing it must not: no contact details, price, or text that reads like a secret", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await saveHandoff(db, pm, project.id, {
        clientExpectations: "Their password is hunter2 and the login is on file",
      });
      await saveBrief(db, pm, project.id, "cover_design", {
        status: "submitted",
        answers: { authorName: "Ada Author", title: "A Fine Book" },
      });
      const { input, withheld } = await buildAnalysisInput(db, project.id, NOW);
      const sent = JSON.stringify(input);

      expect(sent).not.toContain("hunter2");
      expect(input.handoff?.clientExpectations).toBe("[withheld]");
      expect(withheld.map((w) => w.where)).toContain("What the client expects");
      // Nothing that identifies or prices the client is named in the input.
      expect(sent).not.toMatch(/example\.(com|invalid)/);
      expect(sent).not.toMatch(/agreedPrice|priceCents|listPrice|internalNotes/);
      expect(input.briefs.some((b) => b.brief.toLowerCase().includes("cover"))).toBe(true);
    }));

  it("drops an answer that carries something it must not store, and records a bad answer as an error", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const leaky = {
        ...answer,
        flags: [{ ...answer.flags[0], detail: "Use the password: hunter2 to open the file" }],
      };
      const outcome = await analyseProject(db, fake(leaky).provider, CONFIG, project.id, { now: NOW });
      expect(outcome).toMatchObject({ status: "done", suggestions: 1 });
      expect((await proposalsOf(db, project.id)).map((p) => p.payload.kind)).toEqual(["task_suggestion"]);

      const wrong = await analyseProject(
        db,
        fake({ summary: "x", flags: "none" }).provider,
        CONFIG,
        project.id,
        { now: NOW, force: true },
      );
      expect(wrong.status).toBe("failed");
      const failed = (await db.select().from(aiRuns).where(eq(aiRuns.projectId, project.id))).filter(
        (r) => r.error,
      );
      expect(failed).toHaveLength(1);
      expect(failed[0].suggestions).toBe(0);
    }));

  it("waits before retrying after a failure, so a broken key is not hammered", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const broken = fake(() => {
        throw new AiError("The key was refused");
      });
      expect(await analyseProject(db, broken.provider, CONFIG, project.id, { now: NOW })).toMatchObject({
        status: "failed",
        error: "The key was refused",
      });
      const soon = new Date(NOW.getTime() + 10 * 60_000);
      expect(await analyseProject(db, broken.provider, CONFIG, project.id, { now: soon })).toEqual({
        status: "skipped",
        reason: "retry_later",
      });
      expect(broken.asked).toHaveLength(1);
      const later = new Date(NOW.getTime() + 2 * 60 * 60_000);
      await analyseProject(db, broken.provider, CONFIG, project.id, { now: later });
      expect(broken.asked).toHaveLength(2);
    }));

  it("leaves a book with no handoff and no answers alone", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const { provider, asked } = fake();
      expect(await analyseProject(db, provider, CONFIG, project.id, { now: NOW })).toEqual({
        status: "skipped",
        reason: "nothing_to_read",
      });
      expect(asked).toHaveLength(0);
    }));

  it("names a point the same way whatever its wording or case", () => {
    expect(suggestionKey("scope_flag", "Audiobook promised!")).toBe(
      suggestionKey("scope_flag", "  audiobook   PROMISED"),
    );
    expect(suggestionKey("scope_flag", "Audiobook")).not.toBe(suggestionKey("task_suggestion", "Audiobook"));
  });

  it("queues grounded suggestedComments on existing deliverable cards and posts on approval", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const cover = await addClientWork(db, pm, project.id, { type: "cover" });
      const { provider } = fake({
        summary: "Cover brief notes are ready.",
        flags: [],
        suggestedTasks: [],
        suggestedComments: [
          {
            cardId: cover.id,
            message: "Author requested matte finish and bold serif title.",
            reason: "Recorded in the cover brief.",
            evidence: ["Cover brief: style"],
            mentions: ["owner"],
            sources: [{ kind: "handoff", quote: "Matte finish" }],
          },
        ],
      });
      expect(await analyseProject(db, provider, CONFIG, project.id, { now: NOW })).toMatchObject({
        status: "done",
        suggestions: 1,
      });
      const [proposal] = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(proposal.payload).toMatchObject({ kind: "card_comment", taskId: cover.id });
      await decideProposal(db, pm, proposal.id, { decision: "approve" });
      expect(await listComments(db, pm, cover.id)).toMatchObject([
        { authorType: "ai", sources: [{ kind: "handoff", label: "Sales handoff", quote: "Matte finish" }] },
      ]);
    }));
});
