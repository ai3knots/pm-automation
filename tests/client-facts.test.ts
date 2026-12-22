// The project agent's memory: every fact has a record behind it, a changed one is replaced and
// not lost, and what a person confirmed, removed, added or ticked is never the agent's to undo.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { agentProposals, clientFacts, comments, emails, leadNotes, tasks, timelineEntries } from "../src/db/schema";
import type { PlanStep } from "../src/lib/client-agent";
import type { FactSource } from "../src/lib/client-facts";
import { textComment } from "../src/lib/comment-doc";
import { memoriesForJune } from "../src/server/agent/memory";
import { addStep, getClientState, mergeSteps, planChanges, savePlan, setStepDone } from "../src/server/ai/client-state";
import { askAuditThread, createAuditThread, runClientAgent } from "../src/server/ai/harness";
import type { AiProvider, AiTurnRequest } from "../src/server/ai/provider";
import { deleteComment } from "../src/server/comments";
import { createLeadNote, deleteLeadNote } from "../src/server/leads";
import { confirmFact, endFact, listFacts, pastFacts, rememberFacts, resolveSource } from "../src/server/memory/facts";
import { teamNotes } from "../src/server/memory/team-notes";
import { logInteraction } from "../src/server/timeline";
import { changeWorkspace, getWorkspace } from "../src/server/workspace";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };
const NOW = new Date("2026-11-04T14:00:00Z");
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true", BUSINESS_HOURS: "09:00-18:00" };
const after = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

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
  return { provider, seen: () => JSON.stringify(asked.map((r) => r.messages)) };
}

const agentSays = { staffId: null, confirmed: false };
const source: FactSource = { kind: "handoff", id: "x", label: "Sales handoff" };
const fact = (text: string, extra: object = {}) => ({
  fact: { kind: "promise" as const, bookId: null, text, ...extra },
  source,
});

async function mailFrom(db: Db, clientId: string, extra: Partial<typeof emails.$inferInsert> = {}) {
  const [mail] = await db
    .insert(emails)
    .values({
      state: "received",
      address: "author@example.invalid",
      subject: "Cover",
      body: "Three covers please",
      messageId: `<${Math.random()}@example.invalid>`,
      senderVerified: true,
      clientId,
      occurredAt: NOW,
      ...extra,
    })
    .returning();
  return mail;
}

describe("where a fact may come from", () => {
  it("is a record of this client, and never an unverified or withheld email", () =>
    rolledBack(async (db) => {
      const mine = await addManagedProject(db, "The Night Ledger");
      const other = await addManagedProject(db, "Another Book");
      const good = await mailFrom(db, mine.client.id);
      const forged = await mailFrom(db, mine.client.id, { senderVerified: false });
      const held = await mailFrom(db, mine.client.id, { heldBack: "a password" });
      const theirs = await mailFrom(db, other.client.id);
      const from = (id: string) => resolveSource(db, mine.client.id, { kind: "email", id });

      expect(await from(good.id)).toMatchObject({ ok: true, source: { kind: "email", id: good.id } });
      expect(await from(forged.id)).toMatchObject({ ok: false, error: expect.stringContaining("not verified") });
      expect((await from(held.id)).ok).toBe(false);
      expect((await from(theirs.id)).ok).toBe(false);
      expect((await resolveSource(db, mine.client.id, { kind: "handoff", id: other.project.id })).ok).toBe(false);
    }));
});

describe("what the agent knows", () => {
  it("replaces a fact without losing it, and keeps no secret, repeat or stranger's book", () =>
    rolledBack(async (db) => {
      const { client } = await addManagedProject(db);
      const other = await addManagedProject(db, "Another Book");
      const [two] = await rememberFacts(db, client.id, [fact("We promised two cover concepts.")], agentSays, NOW);
      if (!two.ok) throw new Error(two.error);

      const results = await rememberFacts(
        db,
        client.id,
        [
          fact("We promised three cover concepts.", { replaces: two.id }),
          fact("we promised THREE cover concepts"),
          fact("His password is hunter2."),
          fact("About another book.", { bookId: other.project.id }),
        ],
        agentSays,
        after(5),
      );
      expect(results.map((r) => r.ok)).toEqual([true, false, false, false]);
      expect((await listFacts(db, client.id)).map((f) => f.text)).toEqual(["We promised three cover concepts."]);
      expect(await pastFacts(db, client.id)).toMatchObject([
        { text: "We promised two cover concepts.", replacedBy: "We promised three cover concepts." },
      ]);
    }));

  it("leaves what a person confirmed or removed to people", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      const [kept, wrong] = await rememberFacts(db, client.id, [fact("He wants a matte cover."), fact("He lives abroad.")], agentSays, NOW);
      if (!kept.ok || !wrong.ok) throw new Error("not kept");
      await confirmFact(db, client.id, kept.id, pm.id, NOW);
      await endFact(db, client.id, wrong.id, { staffId: pm.id, reason: "Wrong" }, NOW);

      expect(await endFact(db, client.id, kept.id, { staffId: null, reason: "Changed" }, NOW)).toMatchObject({ ok: false });
      const [beside, again] = await rememberFacts(
        db,
        client.id,
        [fact("He wants a gloss cover.", { replaces: kept.id }), fact("He lives abroad.")],
        agentSays,
        after(5),
      );
      expect(beside).toMatchObject({ ok: true, note: expect.stringContaining("Ask the PM") });
      expect(again.ok).toBe(false);
      expect((await listFacts(db, client.id)).map((f) => f.text).sort()).toEqual(["He wants a gloss cover.", "He wants a matte cover."]);

      // A person may replace it.
      await rememberFacts(db, client.id, [fact("Matte, with foil.", { replaces: kept.id })], { staffId: pm.id, confirmed: true }, after(6));
      const now = await listFacts(db, client.id);
      expect(now.find((f) => f.text === "Matte, with foil.")?.confirmedBy).toBe(pm.name);
      expect(now.some((f) => f.text === "He wants a matte cover.")).toBe(false);
    }));

  it("goes when a person deletes or corrects its source, unless they confirmed the fact", () =>
    rolledBack(async (db) => {
      const { client, pm, project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      const note = await createLeadNote(db, admin, client.id, { body: "Wants gloss" });
      const logged = await logInteraction(db, pm, project.id, { kind: "call", summary: "Wants two covers" });
      const [card] = await db
        .insert(tasks)
        .values({ projectId: project.id, title: "Cover", assigneeId: pm.id, createdById: pm.id, priority: "medium", estimatedHours: 1, position: "a0" })
        .returning();
      const [comment] = await db
        .insert(comments)
        .values({ taskId: card.id, authorId: pm.id, body: textComment([{ type: "text", text: "Spine is late" }]) })
        .returning();

      const from = async (kind: "team_note" | "comment", id: string, text: string) => {
        const found = await resolveSource(db, client.id, { kind, id });
        if (!found.ok) throw new Error(found.error);
        const [made] = await rememberFacts(db, client.id, [{ ...fact(text), source: found.source }], agentSays, NOW);
        if (!made.ok) throw new Error(made.error);
        return made.id;
      };
      await from("team_note", note.id, "From the note.");
      const sure = await from("team_note", note.id, "From the note, confirmed.");
      await confirmFact(db, client.id, sure, pm.id, NOW);
      await from("team_note", logged.id, "From the call.");
      await from("comment", comment.id, "From the comment.");

      await deleteLeadNote(db, admin, client.id, note.id);
      await logInteraction(db, pm, project.id, { kind: "call", summary: "Wants three covers", correctsEntryId: logged.id });
      await deleteComment(db, pm, comment.id);
      expect((await listFacts(db, client.id)).map((f) => f.text)).toEqual(["From the note, confirmed."]);
    }));

  it("gives June only confirmed preferences that are fit to say", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      const made = await rememberFacts(
        db,
        client.id,
        [
          fact("Prefers a short call.", { kind: "preference" }),
          fact("Prefers to argue about the refund.", { kind: "preference" }),
          fact("We promised a free audiobook."),
          fact("Prefers mornings.", { kind: "preference" }),
        ],
        agentSays,
        NOW,
      );
      expect(await memoriesForJune(db, client.id, NOW)).toEqual([]);
      for (const m of made.slice(0, 3)) if (m.ok) await confirmFact(db, client.id, m.id, pm.id, NOW);
      expect(await memoriesForJune(db, client.id, NOW)).toEqual(["Prefers a short call."]);
    }));
});

describe("the plan", () => {
  const step = (id: string, extra: Partial<PlanStep> = {}): PlanStep => ({
    id,
    bookId: null,
    what: `Step ${id}`,
    who: "agent",
    due: null,
    done: false,
    ...extra,
  });

  it("keeps a person's steps and ticks whatever the agent sends", () => {
    const before = [
      step("theirs", { byId: "pm" }),
      step("reworded", { byId: "pm" }),
      step("ticked", { done: true, tickedAt: after(-60).toISOString() }),
      step("reopened", { tickedAt: after(2).toISOString() }),
      step("mine"),
      step("gone"),
    ];
    const { steps, changes } = mergeSteps(
      before,
      [
        { ...step("reworded"), what: "Something else", done: true },
        { ...step("ticked"), done: false },
        { ...step("reopened"), done: true },
        { ...step("mine"), due: "2026-11-09" },
        { ...step("x"), id: null, what: "New" },
      ],
      NOW,
    );
    const of = (id: string) => steps.find((s) => s.id === id);
    expect(of("theirs")).toMatchObject({ what: "Step theirs", done: false });
    expect(of("reworded")).toMatchObject({ what: "Step reworded", done: true });
    expect(of("ticked")?.done).toBe(true);
    expect(of("reopened")?.done).toBe(false);
    expect(of("mine")?.due).toBe("2026-11-09");
    expect(of("gone")).toBeUndefined();
    expect(changes.map((c) => c.change).sort()).toEqual(["added", "changed", "done", "dropped"]);
  });

  it("never drops a person's step for room", () => {
    const theirs = Array.from({ length: 5 }, (_, i) => step(`p${i}`, { byId: "pm" }));
    const many = Array.from({ length: 25 }, (_, i) => ({ ...step(`n${i}`), id: null }));
    const { steps } = mergeSteps(theirs, many, NOW);
    expect(steps).toHaveLength(25);
    expect(steps.filter((s) => s.byId)).toHaveLength(5);
  });

  it("writes down every change and who made it", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      const made = await addStep(db, client.id, pm.id, { bookId: null, what: "Ring the printer", who: "pm", due: null }, NOW);
      if (!made.ok) throw new Error(made.error);
      const empty = { summary: "", bookLines: [], waitingOn: [], questions: [] };
      await savePlan(db, client.id, { ...empty, steps: [{ bookId: null, what: "Send covers", why: "He asked", who: "team", due: null, done: false }] }, after(1));
      await setStepDone(db, client.id, pm.id, made.step.id, true, after(2));

      expect((await getClientState(db, client.id)).steps.map((s) => [s.what, s.done])).toEqual([
        ["Ring the printer", true],
        ["Send covers", false],
      ]);
      expect(await planChanges(db, client.id)).toMatchObject([
        { change: "done", what: "Ring the printer", by: pm.name },
        { change: "added", what: "Send covers", why: "He asked", by: "the agent" },
        { change: "added", what: "Ring the printer", by: pm.name },
      ]);
    }));
});

describe("the agent and the chat using the memory", () => {
  it("remembers from a logged call, refuses a made-up source, and reads it back next time", () =>
    rolledBack(async (db) => {
      const { client, pm, project } = await addManagedProject(db, "The Night Ledger");
      const [entry] = await db
        .insert(timelineEntries)
        .values({ projectId: project.id, kind: "call", summary: "He wants three covers", recordedByType: "staff", recordedByStaffId: pm.id, occurredAt: NOW, recordedAt: NOW })
        .returning();
      const say = (text: string, id: string) => ({ kind: "decision", bookId: project.id, text, source: { kind: "team_note", id } });
      const first = calls({
        name: "remember",
        args: { facts: [say("Three cover concepts, not two.", entry.id), say("He is moving house.", client.id)] },
      });
      const run = await runClientAgent(db, first.provider, CONFIG, client.id, { now: NOW, env: ENV });
      expect(run.status).toBe("done");
      expect(first.seen()).toContain("Read the handoff");
      expect(await listFacts(db, client.id)).toMatchObject([
        { text: "Three cover concepts, not two.", confirmedBy: null, sources: [{ kind: "team_note", id: entry.id }] },
      ]);

      const second = calls();
      await runClientAgent(db, second.provider, CONFIG, client.id, { now: after(5), env: ENV, force: true });
      expect(second.seen()).toContain("Three cover concepts, not two.");
    }));

  it("logs a call told in the chat, holds what it understood for a yes, and takes a plain statement as so", () =>
    rolledBack(async (db) => {
      const { client, pm, project } = await addManagedProject(db, "The Night Ledger");
      const thread = await createAuditThread(db, pm, { clientId: client.id });
      const say = async (...toCall: Call[]) =>
        (await askAuditThread(db, calls(...toCall).provider, pm, thread.id, { message: "…" }, { env: ENV, now: NOW })).assistantMessage.toolSummary;

      const [logged] = await say({ name: "log_interaction", args: { bookId: project.id, kind: "call", summary: "He wants a matte cover", happenedOn: "2026-11-03" } });
      expect(logged).toMatchObject({ ok: true });
      const [entry] = await db.select().from(timelineEntries).where(eq(timelineEntries.summary, "He wants a matte cover"));
      expect(entry.occurredAt.toISOString()).toContain("2026-11-03");

      const one = (text: string) => [{ kind: "preference", bookId: null, text }];
      await say({ name: "remember_facts", args: { noteId: entry.id, facts: one("Wants a matte cover.") } });
      await say({ name: "remember_facts", args: { noteId: null, facts: one("Prefers mornings.") } });
      const facts = await listFacts(db, client.id);
      const of = (text: string) => facts.find((f) => f.text === text)!;
      expect(of("Wants a matte cover.").confirmedBy).toBeNull();
      expect(of("Prefers mornings.").confirmedBy).toBe(pm.name);

      await say({ name: "confirm_facts", args: { factIds: [of("Wants a matte cover.").id] } });
      expect((await listFacts(db, client.id)).every((f) => f.confirmedBy === pm.name)).toBe(true);
    }));

  it("lets only the client's own people confirm or remove a fact", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      const other = await addStaff(db, "pm");
      const [made] = await rememberFacts(db, client.id, [fact("Two covers.")], agentSays, NOW);
      if (!made.ok) throw new Error(made.error);
      await expect(changeWorkspace(db, other, client.id, { action: "confirm_fact", factId: made.id })).rejects.toThrow();
      await changeWorkspace(db, pm, client.id, { action: "confirm_fact", factId: made.id });
      expect((await getWorkspace(db, pm, client.id)).facts).toMatchObject([{ text: "Two covers.", confirmedBy: pm.name }]);
      await changeWorkspace(db, pm, client.id, { action: "remove_fact", factId: made.id });
      expect((await getWorkspace(db, pm, client.id)).facts).toEqual([]);
      expect(await db.select().from(clientFacts)).toHaveLength(1);
    }));

  it("does not take June's own approved update for a call the PM made", () =>
    rolledBack(async (db) => {
      const { client, pm, project } = await addManagedProject(db);
      await db.insert(agentProposals).values({
        source: "system",
        projectId: project.id,
        payload: { kind: "client_update", summary: "June went through the forms" } as never,
        status: "approved",
        decidedById: pm.id,
        decidedAt: NOW,
      });
      await logInteraction(db, pm, project.id, { kind: "call", summary: "June went through the forms", clientSafe: true });
      await logInteraction(db, pm, project.id, { kind: "call", summary: "I rang him about the spine" });
      const notes = await teamNotes(db, { clientId: client.id, bookIds: [project.id] });
      expect(notes.map((n) => n.text)).toEqual(["I rang him about the spine"]);
      expect(await db.select().from(leadNotes)).toHaveLength(0);
    }));
});
