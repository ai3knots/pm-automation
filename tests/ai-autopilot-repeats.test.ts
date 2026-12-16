// The autopilot should act by itself, never say the same thing twice, and never leave a person
// waiting on something that can sort itself out. The model is a script here.
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import {
  agentProposals,
  agentSessions,
  aiActions,
  aiRuns,
  clients,
  emails,
  knowledgeEntries,
  scheduledCalls,
  tasks,
  timelineEntries,
} from "../src/db/schema";
import { AGENT_FLOWS } from "../src/lib/agent";
import { MAX_AI_COMMENTS_PER_DAY } from "../src/lib/ai-progress";
import { addSystemProposal, decideProposal, expireStaleProposals } from "../src/server/agent/proposals";
import { setFlowSwitch } from "../src/server/agent/settings";
import { commentAiCard, raiseEscalation } from "../src/server/ai/actions";
import { analyseProject, sameFlag } from "../src/server/ai/analyse";
import { briefProject } from "../src/server/ai/analyst";
import { assignProject } from "../src/server/ai/assign";
import { logAiAction, setMaster, setMode } from "../src/server/ai/autopilot";
import { buildProjectContext, contextHash } from "../src/server/ai/context";
import { handleInbound } from "../src/server/ai/outreach";
import { gateCall, gateCard } from "../src/server/ai/policy";
import { progressProject } from "../src/server/ai/progress";
import type { AiProvider, AiRequest } from "../src/server/ai/provider";
import { deleteComment } from "../src/server/comments";
import { oncePerFile } from "../src/server/files/registry";
import { saveHandoff } from "../src/server/handoff";
import { ledgerFor } from "../src/server/memory/ledger";
import { addPlan } from "../src/server/plans";
import { updateProject } from "../src/server/projects";
import { updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// A Wednesday, inside business hours. All times are UTC, which is the business zone here.
const NOW = new Date("2026-11-04T10:00:00Z");
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true" };
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

/** A model that gives the same answer to everything, or the text as it is. */
function model(answer: unknown) {
  const asked: AiRequest[] = [];
  const provider: AiProvider = {
    async generate(request) {
      asked.push(request);
      return { text: typeof answer === "string" ? answer : JSON.stringify(answer), inputTokens: 10, outputTokens: 5 };
    },
  };
  return { provider, asked };
}

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  const admin = await addStaff(db, "admin");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await setMaster(db, admin, { enabled: true });
  return { ...made, am, admin };
}

async function withHandoff(db: Db, made: Awaited<ReturnType<typeof setUp>>) {
  await addPlan(db, made.pm, made.project.id, { planCode: "publishing_kickstarter" });
  await saveHandoff(db, made.pm, made.project.id, { manuscriptNotes: "Finished, not edited." });
}

let counter = 0;
async function clientEmail(db: Db, projectId: string, at: Date) {
  counter += 1;
  const [mail] = await db
    .insert(emails)
    .values({
      state: "received",
      address: "client@example.invalid",
      subject: "News",
      body: "A note from me.",
      messageId: `<fix-${counter}@example.invalid>`,
      senderVerified: true,
      projectId,
      occurredAt: at,
    })
    .returning();
  return mail;
}

const commentPayload = (taskId: string) => ({
  kind: "card_comment" as const,
  taskId,
  work: "Cover",
  message: "The client asked for a darker sky.",
  mentionIds: [],
  mentionNames: [],
  sources: [],
  reason: "From the call.",
  evidence: [],
});

describe("cards", () => {
  it("lets a comment on a card leave a move of that card alone, and drops comments past the day's limit", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const card = await addClientWork(db, pm, project.id, { type: "cover" });
      await logAiAction(db, { projectId: project.id, kind: "card_changes", mode: "auto", decision: "executed", summary: "Commented", payload: { type: "comment_card", cardId: card.id }, now: NOW });
      const move = await gateCard(db, { type: "update_card", projectId: project.id, cardId: card.id, changes: { stage: "in_progress" }, now: NOW, env: ENV });
      expect(move.verdict).toBe("execute");

      for (let i = 1; i < MAX_AI_COMMENTS_PER_DAY; i += 1) {
        await logAiAction(db, { projectId: project.id, kind: "card_changes", mode: "auto", decision: "executed", summary: "Commented", payload: { type: "comment_card", cardId: card.id }, now: NOW });
      }
      const extra = await gateCard(db, { type: "comment_card", projectId: project.id, cardId: card.id, message: "One more.", now: NOW, env: ENV });
      expect(extra.verdict).toBe("drop");
    }));

  it("posts the reading's note on a card by itself when cards are on auto", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      await withHandoff(db, made);
      const cover = await addClientWork(db, made.pm, made.project.id, { type: "cover" });
      const { provider } = model({
        summary: "Cover notes are in.",
        flags: [],
        suggestedTasks: [],
        suggestedComments: [
          { cardId: cover.id, message: "Author wants a matte finish.", reason: "In the handoff.", evidence: ["Handoff"], mentions: ["owner"], sources: [{ kind: "handoff" }] },
        ],
      });
      await analyseProject(db, provider, CONFIG, made.project.id, { now: NOW, env: ENV });
      expect(await db.select().from(agentProposals).where(eq(agentProposals.projectId, made.project.id))).toHaveLength(0);
      const [action] = await db.select().from(aiActions).where(and(eq(aiActions.projectId, made.project.id), eq(aiActions.decision, "executed")));
      expect(action.payload).toMatchObject({ type: "comment_card", cardId: cover.id });
    }));

  it("marks an AI comment's action undone when the comment is deleted", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const card = await addClientWork(db, pm, project.id, { type: "cover" });
      const [row] = await db.select().from(tasks).where(eq(tasks.id, card.id));
      const id = await commentAiCard(db, { card: row, message: "Cover brief is in.", mentionIds: [], sources: [], rationale: "x", now: NOW });
      await deleteComment(db, pm, id!);
      const [action] = await db.select().from(aiActions).where(eq(aiActions.projectId, project.id));
      expect(action.undoneAt).not.toBeNull();
    }));
});

describe("suggestions in the inbox", () => {
  it("are withdrawn once their card moves on, or after a week, and cannot then be approved", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const card = await addClientWork(db, pm, project.id, { type: "cover" });
      const other = await addClientWork(db, pm, project.id, { type: "proofreading" });
      const moved = await addSystemProposal(db, project.id, commentPayload(card.id), NOW);
      const old = await addSystemProposal(db, project.id, commentPayload(other.id), new Date(NOW.getTime() - 8 * 86_400_000));
      const fresh = await addSystemProposal(db, project.id, { ...commentPayload(other.id), message: "Another point." }, NOW);
      await updateTask(db, pm, card.id, { stage: "in_progress" });

      expect(await expireStaleProposals(db, NOW)).toBe(2);
      const status = async (id: string) => (await db.select().from(agentProposals).where(eq(agentProposals.id, id)))[0].status;
      expect([await status(moved), await status(old), await status(fresh)]).toEqual(["expired", "expired", "pending"]);
      await expect(decideProposal(db, pm, moved, { decision: "approve" })).rejects.toMatchObject({
        status: 409,
        message: "This card has changed since; the suggestion was withdrawn",
      });

      // Moved since, but not yet swept: withdrawn when someone tries to approve it.
      await updateTask(db, pm, other.id, { stage: "in_progress" });
      await expect(decideProposal(db, pm, fresh, { decision: "approve" })).rejects.toMatchObject({ status: 409 });
      expect(await status(fresh)).toBe("expired");
    }));

  it("refuses an email to an address that is not allowed, before anything is decided", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const id = await addSystemProposal(db, project.id, { kind: "email_draft", to: "someone@example.com", subject: "Hello", text: "Hi.", reason: "" }, NOW);
      const before = process.env.EMAIL_ALLOWLIST;
      process.env.EMAIL_ALLOWLIST = "other@example.com";
      try {
        await expect(decideProposal(db, pm, id, { decision: "approve" })).rejects.toMatchObject({
          status: 409,
          message: "That address is not allowed for email yet; ask an admin to add it",
        });
      } finally {
        if (before === undefined) delete process.env.EMAIL_ALLOWLIST;
        else process.env.EMAIL_ALLOWLIST = before;
      }
      expect((await db.select().from(agentProposals).where(eq(agentProposals.id, id)))[0].status).toBe("pending");
    }));

  it("are not made, or logged, again for a card whose owner is already waiting for a person", () =>
    rolledBack(async (db) => {
      const { project, pm, admin } = await setUp(db);
      await setMode(db, admin, "assignment", { mode: "suggest" });
      const editor = await addStaff(db, "employee", { department: "editing", name: "Free Editor" });
      const first = await addClientWork(db, pm, project.id, { type: "proofreading" });
      const run = (cards: string[]) =>
        assignProject(db, model({ choices: cards.map((cardId) => ({ cardId, staffId: editor.id, rationale: "Free.", evidence: ["load"] })) }).provider, CONFIG, project.id, { now: NOW, env: ENV });
      await run([first.id]);
      const second = await addClientWork(db, pm, project.id, { type: "editorial_review" });
      await run([first.id, second.id]);
      const queued = await db.select().from(aiActions).where(and(eq(aiActions.projectId, project.id), eq(aiActions.decision, "queued")));
      expect(queued.map((a) => a.summary).sort()).toEqual(['Suggested Free Editor for "Editorial review"', 'Suggested Free Editor for "Proofreading"']);
    }));
});

describe("readings of a book", () => {
  it("are not started again by a decision on a suggestion, June's waiting notes, or the AI's own comments", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      await withHandoff(db, made);
      const card = await addClientWork(db, made.pm, made.project.id, { type: "cover" });
      const before = contextHash(await buildProjectContext(db, made.project.id, NOW));
      await db.insert(timelineEntries).values([
        { projectId: made.project.id, occurredAt: NOW, recordedByType: "staff", recordedByStaffId: made.pm.id, kind: "record_change", summary: "Approved a CRM suggestion: Cover note" },
        { projectId: made.project.id, occurredAt: NOW, recordedByType: "staff", recordedByStaffId: made.pm.id, kind: "record_change", summary: "Rejected a voice agent suggestion: A brief answer" },
      ]);
      const [row] = await db.select().from(tasks).where(eq(tasks.id, card.id));
      await commentAiCard(db, { card: row, message: "The cover brief is in.", mentionIds: [], sources: [], rationale: "x", now: NOW });
      expect(contextHash(await buildProjectContext(db, made.project.id, NOW))).toBe(before);
    }));

  it("keep a fresh briefing for half an hour unless the client is in touch", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      await withHandoff(db, made);
      const reply = { status: "on_track", summary: "Calm.", risks: [], nextSteps: [] };
      const { provider, asked } = model(reply);
      await briefProject(db, provider, CONFIG, made.project.id, { now: NOW });
      await saveHandoff(db, made.pm, made.project.id, { manuscriptNotes: "Finished, edited once." });
      expect(await briefProject(db, provider, CONFIG, made.project.id, { now: minutes(10) })).toMatchObject({ reason: "recent" });
      await clientEmail(db, made.project.id, minutes(11));
      expect(await briefProject(db, provider, CONFIG, made.project.id, { now: minutes(12) })).toMatchObject({ status: "done" });
      expect(asked).toHaveLength(2);
    }));

  it("tell the model how we work, and write down a run of bad answers for the digest", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      await withHandoff(db, made);
      await db.insert(knowledgeEntries).values({
        topic: `test_${randomUUID().slice(0, 8)}`,
        audience: "staff",
        question: "Do we ask for the cover form before the welcome call?",
        answer: "No, June reminds the client on the call.",
        state: "approved",
        approvedById: made.admin.id,
        approvedAt: NOW,
      });
      const { provider, asked } = model("not json");
      for (const at of [0, 6, 22]) await analyseProject(db, provider, CONFIG, made.project.id, { now: minutes(at), env: ENV });
      expect(asked).toHaveLength(3);
      expect(asked[0].input).toContain("HOW WE WORK");
      expect(asked[0].input).toContain("June reminds the client on the call");
      const failed = await db.select().from(aiActions).where(and(eq(aiActions.projectId, made.project.id), eq(aiActions.decision, "failed")));
      expect(failed).toHaveLength(1);
      expect(failed[0].kind).toBe("analysis");
    }));

  it("do not read news again when an older event drops out of the day", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const old = await clientEmail(db, project.id, new Date(NOW.getTime() - 23 * 3_600_000));
      const recent = await clientEmail(db, project.id, new Date(NOW.getTime() - 3_600_000));
      const { provider, asked } = model({ actions: [{ type: "none", rationale: "Nothing to move.", evidence: [] }] });
      expect(await progressProject(db, provider, CONFIG, project.id, { now: NOW, env: ENV })).toMatchObject({ status: "done" });
      expect(await progressProject(db, provider, CONFIG, project.id, { now: minutes(120), env: ENV })).toMatchObject({ reason: "no news" });
      const newest = await clientEmail(db, project.id, minutes(130));
      await progressProject(db, provider, CONFIG, project.id, { now: minutes(140), env: ENV });
      expect(asked).toHaveLength(2);
      // Only what is new is shown as new.
      const shown = asked[1].input.split("WHAT IS NEW SINCE THE LAST LOOK:")[1].split("\n\n")[0];
      expect(shown).toContain(newest.id);
      expect(shown).not.toContain(recent.id);
      expect(shown).not.toContain(old.id);
    }));

  it("know a flag raised before from the same place in other words", () => {
    const earlier = { title: "Mismatch in publishing category selection", flagKind: "contradiction", evidence: ["Formatting brief: categories"] };
    expect(sameFlag(earlier, { title: "Unexpected category choice for crime novel", flagKind: "contradiction", evidence: ["Formatting and publishing brief: categories"] })).toBe(true);
    expect(sameFlag(earlier, { title: "Audiobook promised", flagKind: "contradiction", evidence: ["Handoff: promises"] })).toBe(false);
    expect(sameFlag(earlier, { title: "Unexpected category choice", flagKind: "scope_mismatch", evidence: ["Formatting brief: categories"] })).toBe(false);
  });
});

describe("warnings and client email", () => {
  it("raises the same warning once while its card is open", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const warn = (now: Date) => raiseEscalation(db, { projectId: project.id, to: "both", title: "Client is unhappy", summary: "Read it.", rationale: "x", now });
      const first = await warn(NOW);
      expect(first).not.toBeNull();
      expect(await warn(new Date(NOW.getTime() + 86_400_000))).toBeNull();
      await db.update(tasks).set({ stage: "completed" }).where(eq(tasks.id, first!));
      expect(await warn(new Date(NOW.getTime() + 2 * 86_400_000))).not.toBeNull();
    }));

  it("gives an email the AI could not read to a person, once", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const mail = await clientEmail(db, project.id, minutes(-60));
      for (let i = 0; i < 3; i += 1) {
        await db.insert(aiRuns).values({ job: "inbound", projectId: project.id, inputHash: mail.id, model: "m", promptVersion: "p", error: "boom", createdAt: minutes(-50 + i) });
      }
      const w = { db, provider: model({}).provider, config: CONFIG, mailbox: null, env: ENV, now: NOW };
      expect(await handleInbound(w, mail.id)).toMatchObject({ status: "done" });
      expect(await handleInbound(w, mail.id)).toMatchObject({ status: "skipped" });
      const cards = await db.select().from(tasks).where(and(eq(tasks.projectId, project.id), eq(tasks.title, "A client email needs a person")));
      expect(cards).toHaveLength(1);
    }));
});

describe("calls and files", () => {
  it("cancels a queued call once a person has reached the client, and stops announcing it", () =>
    rolledBack(async (db) => {
      const { project, client, admin } = await setUp(db);
      for (const name of AGENT_FLOWS) await setFlowSwitch(db, admin, name, { enabled: true });
      await db.update(clients).set({ phone: "+12076002250" }).where(eq(clients.id, client.id));
      const [call] = await db
        .insert(scheduledCalls)
        .values({ projectId: project.id, flow: "welcome_call", earliestAt: minutes(-1), latestAt: minutes(60), createdAt: minutes(-120) })
        .returning();
      await db.insert(agentSessions).values({
        flow: "welcome_call",
        mode: "phone",
        projectId: project.id,
        clientId: client.id,
        tokenHash: randomUUID(),
        connected: true,
        expiresAt: minutes(60),
        createdAt: minutes(-119),
      });
      const ledger = await ledgerFor(db, { clientId: client.id, projectId: project.id, audience: "client_safe", now: NOW });
      expect(ledger.commitments.map((c) => c.what)).not.toContain("Another call from June is planned");
      const env = { ...ENV, AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40), CALL_ALLOWLIST: "+12076002250" };
      expect(await gateCall(db, call, { now: NOW, env })).toMatchObject({
        verdict: "cancel",
        reasons: ["The client was reached by another call after this one was queued"],
      });
    }));

  it("lists the same file sent twice for a book once", () => {
    const rows = [
      { id: "b", sha256: "same", projectId: "p" },
      { id: "a", sha256: "same", projectId: "p" },
      { id: "c", sha256: "same", projectId: "q" },
      { id: "d", sha256: null, projectId: "p" },
    ];
    expect(oncePerFile(rows).map((r) => r.id)).toEqual(["b", "c", "d"]);
  });
});
