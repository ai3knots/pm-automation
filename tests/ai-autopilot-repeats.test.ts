// The autopilot should act by itself, never say the same thing twice, and never leave a person
// waiting on something that can sort itself out. The model is a script here.
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { agentProposals, agentSessions, aiActions, clients, scheduledCalls, tasks } from "../src/db/schema";
import { AGENT_FLOWS } from "../src/lib/agent";
import { MAX_AI_COMMENTS_PER_DAY } from "../src/lib/ai-progress";
import { addSystemProposal, decideProposal, expireStaleProposals } from "../src/server/agent/proposals";
import { setFlowSwitch } from "../src/server/agent/settings";
import { commentAiCard, raiseEscalation } from "../src/server/ai/actions";



import { logAiAction, setMaster } from "../src/server/ai/autopilot";


import { gateCall, gateCard } from "../src/server/ai/policy";


import { deleteComment } from "../src/server/comments";
import { oncePerFile } from "../src/server/files/registry";

import { ledgerFor } from "../src/server/memory/ledger";

import { updateProject } from "../src/server/projects";
import { updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// A Wednesday, inside business hours. All times are UTC, which is the business zone here.
const NOW = new Date("2026-11-04T10:00:00Z");
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true" };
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

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  const admin = await addStaff(db, "admin");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await setMaster(db, admin, { enabled: true });
  return { ...made, am, admin };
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
