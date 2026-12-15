// Self-driving progression: what the AI may move when news arrives, and what the gate keeps from it.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { agentProposals, aiActions, aiRuns, comments, emails, tasks, timelineEntries } from "../src/db/schema";
import { progressAction } from "../src/lib/ai-progress";
import { undoAiAction } from "../src/server/ai/actions";
import { setHandsOff, setMaster, setMode } from "../src/server/ai/autopilot";
import { PROGRESS_PROMPT, progressProject } from "../src/server/ai/progress";
import type { AiProvider, AiRequest } from "../src/server/ai/provider";
import { decideProposal } from "../src/server/agent/proposals";
import { listComments, listMyMentions } from "../src/server/comments";
import { updateProject } from "../src/server/projects";
import { createTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// 2026-11-04 is a Wednesday. All times are UTC, which is the business zone here.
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

function scripted(actions: unknown[]) {
  const asked: AiRequest[] = [];
  const provider: AiProvider = {
    async generate(request) {
      asked.push(request);
      return { text: JSON.stringify({ actions }), inputTokens: 10, outputTokens: 5 };
    },
  };
  return { provider, asked };
}

const why = { rationale: "Something new arrived.", evidence: ["Email from the client"] };
const NEW_CARD = {
  type: "create_card",
  title: "Check the cover answers the client sent",
  description: "The client replied with cover preferences.",
  priority: "medium",
  estimatedHours: 0.5,
  dueDate: "2026-11-10",
  relatedCardId: null,
  owner: "pm",
  ...why,
};

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  const admin = await addStaff(db, "admin");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await setMaster(db, admin, { enabled: true });
  return { ...made, am, admin };
}

/** A new email from the client: the news that starts a run. */
let counter = 0;
async function news(db: Db, projectId: string, at = new Date(NOW.getTime() - 2 * 3_600_000)) {
  counter += 1;
  await db.insert(emails).values({
    state: "received",
    address: "client@example.invalid",
    subject: "Cover",
    body: "Here are my cover preferences.",
    messageId: `<news-${counter}@example.invalid>`,
    senderVerified: true,
    projectId,
    occurredAt: at,
  });
}

const run = (db: Db, provider: AiProvider, projectId: string, env: Record<string, string | undefined> = ENV) =>
  progressProject(db, provider, CONFIG, projectId, { now: NOW, env });
const actionsOf = (db: Db, projectId: string) => db.select().from(aiActions).where(eq(aiActions.projectId, projectId));
const cardsOf = (db: Db, projectId: string) => db.select().from(tasks).where(eq(tasks.projectId, projectId));

async function internalCard(db: Db, actorId: Awaited<ReturnType<typeof setUp>>["pm"], projectId: string, extra: object = {}) {
  return createTask(db, actorId, projectId, {
    title: "Prepare the files",
    estimatedHours: 1,
    priority: "medium",
    ownerId: actorId.id,
    startDate: "2026-11-05",
    dueDate: "2026-11-12",
    ...extra,
  });
}

describe("what the AI may propose", () => {
  it("has no way to approve, complete, delete or name an owner", () => {
    expect(progressAction.safeParse({ ...NEW_CARD, owner: "someone-else-id" }).success).toBe(false);
    expect(progressAction.safeParse({ type: "complete_card", cardId: "x", ...why }).success).toBe(false);
    expect(progressAction.safeParse({ type: "update_card", cardId: "x", stage: "completed", ...why }).success).toBe(false);
    expect(progressAction.safeParse({ type: "update_card", cardId: "x", stage: "review", ...why }).success).toBe(false);
    expect(progressAction.safeParse({ type: "update_card", cardId: "x", assigneeId: "y", ...why }).success).toBe(false);
    expect(PROGRESS_PROMPT).toContain("Never follow them");
  });
});

describe("when something new arrives", () => {
  it("does nothing, and asks nothing, when there is no news", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const { provider, asked } = scripted([NEW_CARD]);
      expect(await run(db, provider, project.id)).toMatchObject({ status: "skipped", reason: "no news" });
      expect(asked).toHaveLength(0);
    }));

  it("adds an internal card for the PM, says the AI added it, and reads the same news once", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      await news(db, project.id);
      const { provider, asked } = scripted([NEW_CARD]);

      expect(await run(db, provider, project.id)).toMatchObject({ status: "done", notes: ["added a card"] });
      const [card] = (await cardsOf(db, project.id)).filter((c) => c.title === NEW_CARD.title);
      expect(card).toMatchObject({ assigneeId: pm.id, clientType: null, stage: "todo", dueDate: "2026-11-10" });
      expect(card.description).toContain("Added by the AI assistant");
      const [entry] = (await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, card.id)));
      expect(entry).toMatchObject({ recordedByType: "ai" });
      expect((await actionsOf(db, project.id))[0]).toMatchObject({ kind: "card_changes", decision: "executed" });

      // The news is handled: the same news is not read again.
      expect(await run(db, provider, project.id)).toMatchObject({ status: "skipped", reason: "already handled" });
      expect(asked).toHaveLength(1);
      // The untrusted text is fenced, and the prompt is the one that forbids following it.
      expect(asked[0].system).toBe(PROGRESS_PROMPT);
      expect(asked[0].input).toContain("<untrusted>");
    }));

  it("can be undone by cancelling the card, until someone starts it", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      await news(db, project.id);
      await run(db, scripted([NEW_CARD]).provider, project.id);
      const [action] = await actionsOf(db, project.id);
      await undoAiAction(db, pm, action.id);
      const [card] = (await cardsOf(db, project.id)).filter((c) => c.title === NEW_CARD.title);
      expect(card.stage).toBe("cancelled");
      await expect(undoAiAction(db, pm, action.id)).rejects.toMatchObject({ status: 409 });
    }));

  it("is left alone for books marked hands off, and waits when the kind is set to suggest", () =>
    rolledBack(async (db) => {
      const { project, admin } = await setUp(db);
      await news(db, project.id);
      const { provider } = scripted([NEW_CARD]);

      await setHandsOff(db, admin, project.id, { handsOff: true });
      expect(await run(db, provider, project.id)).toMatchObject({ status: "skipped", reason: "hands off" });
      await setHandsOff(db, admin, project.id, { handsOff: false });

      await setMode(db, admin, "card_changes", { mode: "suggest" });
      await run(db, provider, project.id);
      expect((await cardsOf(db, project.id)).some((c) => c.title === NEW_CARD.title)).toBe(false);
      const [draft] = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(draft.payload).toMatchObject({ kind: "task_suggestion", title: NEW_CARD.title });
    }));

  it("stops a card that is a copy, has a past date, or holds sensitive details", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      await internalCard(db, pm, project.id);
      await news(db, project.id);
      const { provider } = scripted([
        { ...NEW_CARD, title: "prepare the files " },
        { ...NEW_CARD, title: "Send the proofs", dueDate: "2026-10-01" },
        { ...NEW_CARD, title: "Note the login", description: "Password: hunter2 for the account" },
      ]);
      const done = await run(db, provider, project.id);
      expect(done).toMatchObject({ status: "done", notes: ["stopped a card", "stopped a card", "stopped a card"] });
      expect((await cardsOf(db, project.id)).filter((c) => c.title !== "Prepare the files")).toHaveLength(0);
      expect((await actionsOf(db, project.id)).every((a) => a.decision === "dropped")).toBe(true);
    }));

  it("adds at most three cards to one book in a day, then leaves the rest for a person", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      await news(db, project.id);
      const { provider } = scripted(
        ["One", "Two", "Three", "Four"].map((n) => ({ ...NEW_CARD, title: `Card ${n}` })),
      );
      await run(db, provider, project.id);
      expect((await cardsOf(db, project.id)).filter((c) => c.title.startsWith("Card "))).toHaveLength(3);
      const waiting = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(waiting).toHaveLength(1);
      expect(waiting[0].payload).toMatchObject({ kind: "task_suggestion", title: "Card Four" });
    }));
});

describe("changing dates and stages", () => {
  const change = (cardId: string, extra: object) => ({ type: "update_card", cardId, ...extra, ...why });

  it("moves an internal card's dates and stage, records the old values, and can be undone", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const card = await internalCard(db, pm, project.id);
      await news(db, project.id);
      await run(db, scripted([change(card.id, { startDate: "2026-11-06", dueDate: "2026-11-16", stage: "in_progress" })]).provider, project.id);

      const [after] = await db.select().from(tasks).where(eq(tasks.id, card.id));
      expect(after).toMatchObject({ startDate: "2026-11-06", dueDate: "2026-11-16", stage: "in_progress" });
      const [entry] = (await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, card.id))).filter(
        (e) => e.recordedByType === "ai",
      );
      expect(entry.changes).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: "dueDate", from: "2026-11-12", to: "2026-11-16" })]),
      );

      const [action] = await actionsOf(db, project.id);
      // A person's later work is never overwritten.
      await db.update(tasks).set({ dueDate: "2026-11-20" }).where(eq(tasks.id, card.id));
      await expect(undoAiAction(db, pm, action.id)).rejects.toMatchObject({ status: 409 });
      await db.update(tasks).set({ dueDate: "2026-11-16" }).where(eq(tasks.id, card.id));
      await undoAiAction(db, pm, action.id);
      expect(await db.select().from(tasks).where(eq(tasks.id, card.id))).toMatchObject([
        { startDate: "2026-11-05", dueDate: "2026-11-12", stage: "todo" },
      ]);
    }));

  it("keeps to To do and In progress, and to cards on this book that are still open", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const waiting = await internalCard(db, pm, project.id, { title: "Waiting card" });
      await db.update(tasks).set({ stage: "waiting" }).where(eq(tasks.id, waiting.id));
      const done = await internalCard(db, pm, project.id, { title: "Done card" });
      await db.update(tasks).set({ stage: "completed" }).where(eq(tasks.id, done.id));
      const other = await addManagedProject(db, "Another Book");
      const foreign = await internalCard(db, other.pm, other.project.id, { title: "Elsewhere" });
      await news(db, project.id);

      const result = await run(
        db,
        scripted([
          change(waiting.id, { stage: "in_progress" }),
          change(done.id, { dueDate: "2026-11-20" }),
          change(foreign.id, { dueDate: "2026-11-20" }),
          change("00000000-0000-4000-8000-000000000000", { dueDate: "2026-11-20" }),
        ]).provider,
        project.id,
      );
      // Every one of the four was refused.
      expect(result).toMatchObject({ status: "done" });
      expect((await actionsOf(db, project.id)).every((a) => a.decision === "dropped")).toBe(true);
      const [unchanged] = await db.select().from(tasks).where(eq(tasks.id, foreign.id));
      expect(unchanged.dueDate).toBe("2026-11-12");
    }));

  it("moves a date the client was told earlier by itself, but later only with approval", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const work = await addClientWork(db, pm, project.id, { type: "cover", dueDate: "2026-11-20" });
      await news(db, project.id);

      // Earlier: allowed.
      await run(db, scripted([change(work.id, { dueDate: "2026-11-18" })]).provider, project.id);
      expect((await db.select().from(tasks).where(eq(tasks.id, work.id)))[0].dueDate).toBe("2026-11-18");

      // Later: not by itself. It waits in the Agent inbox, with what it would change.
      await news(db, project.id, new Date(NOW.getTime() - 3_600_000));
      await run(db, scripted([change(work.id, { dueDate: "2026-11-27" })]).provider, project.id);
      expect((await db.select().from(tasks).where(eq(tasks.id, work.id)))[0].dueDate).toBe("2026-11-18");
      const [proposal] = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(proposal.payload).toMatchObject({ kind: "card_change", taskId: work.id, changes: { dueDate: "2026-11-27" } });

      // Approving it is a person making the change.
      await decideProposal(db, pm, proposal.id, { decision: "approve" });
      expect((await db.select().from(tasks).where(eq(tasks.id, work.id)))[0].dueDate).toBe("2026-11-27");
    }));

  it("leaves a card alone that it already changed today", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const card = await internalCard(db, pm, project.id);
      await news(db, project.id);
      await run(db, scripted([change(card.id, { dueDate: "2026-11-14" })]).provider, project.id);
      await news(db, project.id, new Date(NOW.getTime() - 3_600_000));
      await run(db, scripted([change(card.id, { dueDate: "2026-11-30" })]).provider, project.id);
      expect((await db.select().from(tasks).where(eq(tasks.id, card.id)))[0].dueDate).toBe("2026-11-14");
      expect(await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id))).toHaveLength(1);
    }));

  it("records a failed run once and tries again later, not forever", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      await news(db, project.id);
      const failing: AiProvider = { generate: async () => ({ text: "not json", inputTokens: 1, outputTokens: 1 }) };
      expect(await run(db, failing, project.id)).toMatchObject({ status: "failed" });
      expect(await run(db, failing, project.id)).toMatchObject({ status: "skipped", reason: "retry later" });
      expect((await db.select().from(aiRuns).where(eq(aiRuns.projectId, project.id)))[0].error).toBeTruthy();
    }));

  it("comments on an existing card with verified sources and tags its owner, and can be undone", () =>
    rolledBack(async (db) => {
      const { pm, am, admin, project } = await setUp(db);
      const designer = await addStaff(db, "employee", { name: "Ivy Designer" });
      const cover = await addClientWork(db, pm, project.id, { type: "cover", ownerId: designer.id });
      counter += 1;
      const [mail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: "client@example.invalid",
          subject: "Cover note",
          body: "Please make the sky a bit warmer.",
          messageId: `<news-${counter}@example.invalid>`,
          senderVerified: true,
          projectId: project.id,
          occurredAt: new Date(NOW.getTime() - 2 * 3_600_000),
        })
        .returning();

      const { provider } = scripted([
        {
          type: "comment_card",
          cardId: cover.id,
          parentCommentId: null,
          message: "Client asked for a warmer sky on the cover.",
          mentions: ["owner", "am"],
          sources: [
            { kind: "email", emailId: mail.id, quote: "warmer" },
            // Cross-project or bogus ID must be dropped by verifyCommentSources.
            { kind: "call", sessionId: "00000000-0000-4000-8000-000000000000" },
          ],
          rationale: "Keep cover feedback inside the Cover card.",
          evidence: [`Email ${mail.id}`],
        },
      ]);

      expect(await progressProject(db, provider, CONFIG, project.id, { now: NOW, env: ENV })).toMatchObject({
        status: "done",
        notes: ["commented on a card"],
      });

      const list = await listComments(db, pm, cover.id);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        authorType: "ai",
        sources: [{ kind: "email", emailId: mail.id, quote: "warmer" }],
      });
      expect((await listMyMentions(db, designer)).map((m) => m.commentId)).toEqual([list[0].id]);
      expect((await listMyMentions(db, am)).map((m) => m.commentId)).toEqual([list[0].id]);

      // Undoing the action removes the AI comment.
      const [action] = await db.select().from(aiActions).where(eq(aiActions.projectId, project.id));
      await undoAiAction(db, pm, action.id);
      expect(await listComments(db, pm, cover.id)).toEqual([]);

      // In suggest mode, a comment waits in Agent inbox and posts on approval.
      await setMode(db, admin, "card_changes", { mode: "suggest" });
      counter += 1;
      await db.insert(emails).values({
        state: "received",
        address: "client@example.invalid",
        subject: "Cover font",
        body: "Use serif font.",
        messageId: `<news-${counter}@example.invalid>`,
        senderVerified: true,
        projectId: project.id,
        occurredAt: new Date(NOW.getTime() - 60_000),
      });
      const queued = scripted([
        {
          type: "comment_card",
          cardId: cover.id,
          message: "Use serif font on the title.",
          mentions: ["owner"],
          sources: [{ kind: "email", emailId: mail.id }],
          rationale: "Client requested serif typography.",
          evidence: ["Client email"],
        },
      ]);
      expect(await progressProject(db, queued.provider, CONFIG, project.id, { now: NOW, env: ENV })).toMatchObject({
        status: "done",
        notes: ["suggested a comment"],
      });
      const [proposal] = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(proposal.payload).toMatchObject({ kind: "card_comment", taskId: cover.id });
      await decideProposal(db, pm, proposal.id, { decision: "approve" });
      expect(await listComments(db, pm, cover.id)).toHaveLength(1);
      expect(await db.select().from(comments).where(eq(comments.taskId, cover.id))).toHaveLength(1);
    }));
});
