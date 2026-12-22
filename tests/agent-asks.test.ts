// The agent asking and being told: questions a person answers, suggestions changed before they
// are approved, and rejections with a reason the agent reads afterwards.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { agentProposals, clientQuestions, comments, tasks } from "../src/db/schema";
import type { ProposalPayload } from "../src/lib/agent";
import { plainText } from "../src/lib/comment-doc";
import type { StaffDto } from "../src/lib/domain";
import { decideProposal, listProposals } from "../src/server/agent/proposals";
import { editProposal } from "../src/server/agent/proposal-edits";
import { closeQuestion, openQuestions, planQuestions } from "../src/server/ai/client-questions";
import { askAuditThread, createAuditThread, runClientAgent } from "../src/server/ai/harness";
import type { AiProvider, AiTurnRequest } from "../src/server/ai/provider";
import { listFacts } from "../src/server/memory/facts";
import { changeWorkspace, getWorkspace } from "../src/server/workspace";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true", BUSINESS_HOURS: "09:00-18:00" };
const NOW = new Date("2026-11-04T14:00:00Z");
const after = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

type Db = Parameters<Parameters<typeof rolledBack>[0]>[0];
type Call = { name: string; args: Record<string, unknown> };

/** A model that makes one round of these calls, then answers. */
function calls(...toCall: Call[]) {
  const asked: AiTurnRequest[] = [];
  const provider: AiProvider = {
    generate: async () => ({ text: "{}", inputTokens: 1, outputTokens: 1 }),
    async generateTurn(request) {
      asked.push(structuredClone(request));
      const first = asked.length === 1;
      return {
        text: first ? "" : "Done.",
        toolCalls: first ? toCall.map((c, i) => ({ id: `${c.name}-${i}`, ...c })) : [],
        inputTokens: 1,
        cachedInputTokens: 0,
        outputTokens: 1,
      };
    },
  };
  return { provider, asked, seen: () => asked.map((r) => JSON.stringify(r.messages)).join("\n") };
}

const plan = (questions: object[]): Call => ({
  name: "save_plan",
  args: { summary: "Onboarding.", books: [], steps: [], waitingOn: [], questions },
});
const ask = (question: string, extra: object = {}) => ({ id: null, bookId: null, question, ...extra });

const run = (db: Db, clientId: string, now: Date, ...toCall: Call[]) => {
  const model = calls(...toCall);
  return runClientAgent(db, model.provider, CONFIG, clientId, { now, env: ENV }).then((outcome) => ({ ...model, outcome }));
};

describe("a question from the agent", () => {
  it("shows with its options, is answered once by the client's own people, and wakes the agent", () =>
    rolledBack(async (db) => {
      const { client, pm, project } = await addManagedProject(db, "The Night Ledger");
      const stranger = await addStaff(db, "pm");
      await run(db, client.id, NOW, plan([ask("Matte or gloss cover?", { bookId: project.id, why: "The printer needs to know.", options: ["Matte", "Gloss"] })]));

      const [question] = (await getWorkspace(db, pm, client.id)).agent.questions;
      expect(question).toMatchObject({ question: "Matte or gloss cover?", bookId: project.id, options: ["Matte", "Gloss"] });

      const send = (who: StaffDto, answer: string | null) =>
        changeWorkspace(db, who, client.id, { action: "answer", questionId: question.id, answer });
      await expect(send(stranger, "Matte")).rejects.toThrow();
      await expect(send(pm, "  ")).rejects.toThrow("Write an answer");
      await expect(send(pm, "The password is hunter2")).rejects.toThrow("private details");
      await send(pm, "Matte");
      await expect(send(pm, "Gloss")).rejects.toThrow("no longer open");
      expect((await getWorkspace(db, pm, client.id)).agent.questions).toEqual([]);

      // The workspace uses the real clock; put the answer on this test's.
      await db.update(clientQuestions).set({ closedAt: after(5) }).where(eq(clientQuestions.id, question.id));
      const next = await run(db, client.id, after(6), {
        name: "remember",
        args: { facts: [{ kind: "decision", bookId: project.id, text: "Matte cover.", source: { kind: "answer", id: question.id } }] },
      });
      expect(next.outcome.status).toBe("done");
      expect(next.seen()).toContain("THE PM'S ANSWERS");
      expect(next.seen()).toContain("Matte");
      expect(await listFacts(db, client.id)).toMatchObject([
        { text: "Matte cover.", confirmedBy: null, sources: [{ kind: "answer", id: question.id }] },
      ]);
      expect((await run(db, client.id, after(20))).outcome).toEqual({ status: "skipped", reason: "nothing_changed" });
    }));

  it("waits for the other answers, but not for long", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      await run(db, client.id, NOW, plan([ask("Matte or gloss cover?"), ask("Is the launch in May?")]));
      const [first] = await openQuestions(db, client.id);
      await closeQuestion(db, client.id, first.id, { staffId: pm.id, answer: "Matte" }, after(5));
      expect((await run(db, client.id, after(8))).outcome.status).toBe("skipped");
      expect((await run(db, client.id, after(16))).outcome.status).toBe("done");
    }));

  it("is not asked again once dealt with, stays while open, and goes when the agent drops it", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      const planned = (...q: string[]) => q.map((question) => ({ bookId: null, question }));
      await planQuestions(db, client.id, planned("Does the client want a matte cover?", "Is the launch in May?", "Who signs off the edit?"), NOW);
      const [matte, launch] = await openQuestions(db, client.id);
      await closeQuestion(db, client.id, matte.id, { staffId: pm.id, answer: "Yes" }, NOW);
      await closeQuestion(db, client.id, launch.id, { staffId: pm.id, answer: null }, NOW);

      const { already } = await planQuestions(
        db,
        client.id,
        planned("Does the client want the matte cover?", "Is the launch in May?", "Does the client want a gloss cover?"),
        after(5),
      );
      expect(already).toHaveLength(2);
      expect((await openQuestions(db, client.id)).map((q) => q.question)).toEqual(["Does the client want a gloss cover?"]);
      const all = await db.select().from(clientQuestions).where(eq(clientQuestions.clientId, client.id));
      expect(all.map((q) => q.outcome ?? "open").sort()).toEqual(["answered", "dismissed", "open", "withdrawn"]);

      // An answer from long ago may no longer hold.
      await planQuestions(db, client.id, planned("Does the client want a matte cover?"), after(60 * 24 * 40));
      expect((await openQuestions(db, client.id)).map((q) => q.question)).toEqual(["Does the client want a matte cover?"]);
    }));

  it("can be answered in the chat", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      await planQuestions(db, client.id, [{ bookId: null, question: "Matte or gloss cover?" }], NOW);
      const [q] = await openQuestions(db, client.id);
      const thread = await createAuditThread(db, pm, { clientId: client.id });
      const model = calls({ name: "answer_question", args: { questionId: q.id, answer: "Matte" } });
      const { assistantMessage } = await askAuditThread(db, model.provider, pm, thread.id, { message: "Matte please" }, { env: ENV, now: NOW });
      expect(model.seen()).toContain("Matte or gloss cover?");
      expect(assistantMessage.toolSummary).toMatchObject([{ ok: true, detail: "Answered: Matte or gloss cover?" }]);
      expect(await openQuestions(db, client.id)).toEqual([]);
    }));
});

describe("a chat that keeps looking things up", () => {
  it("still answers on its last step", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      const thread = await createAuditThread(db, pm, { clientId: client.id });
      let turns = 0;
      const provider: AiProvider = {
        generate: async () => ({ text: "{}", inputTokens: 1, outputTokens: 1 }),
        async generateTurn({ tools }) {
          turns += 1;
          const more = (tools?.length ?? 0) > 0;
          return {
            text: more ? "" : "Three covers, from the last call.",
            toolCalls: more ? [{ id: `c${turns}`, name: "answer_question", args: { questionId: client.id, answer: `${turns}` } }] : [],
            inputTokens: 1,
            cachedInputTokens: 0,
            outputTokens: 1,
          };
        },
      };
      const { assistantMessage } = await askAuditThread(db, provider, pm, thread.id, { message: "How many covers?" }, { env: ENV, now: NOW });
      expect(assistantMessage.content).toBe("Three covers, from the last call.");
      expect(turns).toBe(10);
    }));
});

describe("deciding a suggestion", () => {
  async function commentSuggested(db: Db) {
    const made = await addManagedProject(db, "The Night Ledger");
    const { pm, project } = made;
    const [card] = await db
      .insert(tasks)
      .values({ projectId: project.id, title: "Cover", assigneeId: pm.id, createdById: pm.id, priority: "medium", estimatedHours: 1, position: "a0" })
      .returning();
    const payload: ProposalPayload = {
      kind: "card_comment",
      taskId: card.id,
      work: card.title,
      message: "Please send the spine width.",
      mentionIds: [],
      mentionNames: [],
      sources: [],
      reason: "The printer asked",
      evidence: [],
    };
    const [proposal] = await db.insert(agentProposals).values({ source: "system", projectId: project.id, payload, createdAt: NOW }).returning();
    return { ...made, card, payload, proposal };
  }

  it("carries out what the person changed, keeps the first wording, and tells the agent", () =>
    rolledBack(async (db) => {
      const { client, pm, card, payload, proposal } = await commentSuggested(db);
      const [listed] = await listProposals(db, pm, eq(agentProposals.id, proposal.id));
      expect(listed.editable).toEqual([{ key: "message", label: "Comment", value: "Please send the spine width.", type: "text", max: 2000 }]);

      const decided = await decideProposal(db, pm, proposal.id, { decision: "approve", edits: { message: "Spine width by Friday, please." } });
      expect(decided).toMatchObject({ status: "approved", edited: true });
      const [posted] = await db.select().from(comments).where(eq(comments.taskId, card.id));
      expect(plainText(posted.body)).toContain("Spine width by Friday, please.");
      const [kept] = await db.select().from(agentProposals).where(eq(agentProposals.id, proposal.id));
      expect(kept.editedFrom).toEqual(payload);

      await db.update(agentProposals).set({ decidedAt: after(-30) }).where(eq(agentProposals.id, proposal.id));
      const { seen } = await run(db, client.id, NOW);
      expect(seen()).toContain("Please send the spine width.");
      expect(seen()).toContain("Spine width by Friday, please.");
    }));

  it("keeps the reason for a rejection in front of the agent on later runs", () =>
    rolledBack(async (db) => {
      const { client, pm, card, proposal } = await commentSuggested(db);
      await expect(decideProposal(db, pm, proposal.id, { decision: "reject", reason: "His password is hunter2" })).rejects.toThrow("private details");
      const decided = await decideProposal(db, pm, proposal.id, { decision: "reject", reason: "The printer already has it" });
      expect(decided).toMatchObject({ status: "rejected", reason: "The printer already has it" });
      expect(await db.select().from(comments).where(eq(comments.taskId, card.id))).toHaveLength(0);

      await db.update(agentProposals).set({ decidedAt: after(-30) }).where(eq(agentProposals.id, proposal.id));
      expect((await run(db, client.id, NOW)).seen()).toContain("The printer already has it");
      const later = after(60 * 24 * 14);
      const second = await run(db, client.id, later);
      expect(second.outcome.status).toBe("done");
      expect(second.seen()).toContain("REJECTED BEFORE");
      expect(second.seen()).toContain("The printer already has it");
    }));

  it("changes words and dates only, and never past the rules", () => {
    const email: ProposalPayload = { kind: "email_draft", to: "a@example.invalid", subject: "Hi", text: "Hello", reason: "x" };
    expect(editProposal(email, { subject: "Hi", text: "Hello" })).toBeNull();
    expect(editProposal(email, { text: "Hello there" })).toMatchObject({ to: "a@example.invalid", subject: "Hi", text: "Hello there" });
    expect(() => editProposal(email, { to: "b@example.invalid" })).toThrow("cannot be edited");
    expect(() => editProposal(email, { text: " " })).toThrow("cannot be empty");
    expect(() => editProposal(email, { subject: "Hi\nBcc: b@example.invalid" })).toThrow("one line");
    expect(() => editProposal(email, { text: "Your password is hunter2" })).toThrow("private details");

    const change: ProposalPayload = {
      kind: "card_change",
      taskId: "t",
      work: "Cover",
      changes: { dueDate: "2026-11-20", stage: "in_progress" },
      reason: "x",
      evidence: [],
    };
    expect(editProposal(change, { dueDate: "2026-11-25" })).toMatchObject({ changes: { dueDate: "2026-11-25", stage: "in_progress" } });
    expect(() => editProposal(change, { dueDate: "soon" })).toThrow("not a date");
    expect(() => editProposal(change, { stage: "completed" })).toThrow("cannot be edited");

    const note: ProposalPayload = { kind: "memory_note", note: "Prefers mornings", evidence: "said so" };
    expect(() => editProposal(note, { note: "Wants a refund of 5000" })).toThrow("June cannot be told that");
  });
});
