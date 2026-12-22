import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import { agentProposals, clients, emails, scheduledCalls, tasks } from "../src/db/schema";
import { decideProposal } from "../src/server/agent/proposals";
import { changeScheduledCall } from "../src/server/ai/autopilot";
import { getClientState } from "../src/server/ai/client-state";
import { askAuditThread, createAuditThread } from "../src/server/ai/harness";
import type { AiProvider, AiTurnResponse } from "../src/server/ai/provider";
import { updateLead } from "../src/server/leads";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const NOW = new Date("2026-11-04T14:00:00Z");
const ENV = { AI_ENABLED: "true", BUSINESS_TIME_ZONE: "UTC", CALL_HOURS: "09:00-18:00" };

type Call = { name: string; args: Record<string, unknown> };

/** A model that makes these tool calls, then answers. */
function asks(...calls: Call[]): AiProvider {
  let n = 0;
  const turn = (toolCalls: AiTurnResponse["toolCalls"], text = ""): AiTurnResponse => ({
    text,
    toolCalls,
    inputTokens: 100,
    cachedInputTokens: 0,
    outputTokens: 10,
  });
  return {
    async generate() {
      return { text: "{}", inputTokens: 1, outputTokens: 1 };
    },
    async generateTurn() {
      return n++ === 0 ? turn(calls.map((c, i) => ({ id: `t${i}`, ...c }))) : turn([], "Done.");
    },
  };
}

type Db = Parameters<Parameters<typeof rolledBack>[0]>[0];

async function setup(db: Db) {
  const { pm, project, client } = await addManagedProject(db, "The Night Ledger");
  await updateLead(db, pm, client.id, { email: "author@example.invalid" });
  await db.update(clients).set({ timeZone: "UTC" }).where(eq(clients.id, client.id));
  const cover = await addClientWork(db, pm, project.id, { type: "cover", dueDate: "2026-11-20" });
  const thread = await createAuditThread(db, pm, { clientId: client.id });
  const say = (message: string, ...calls: Call[]) =>
    askAuditThread(db, asks(...calls), pm, thread.id, { message }, { env: ENV, now: NOW }).then(
      (r) => r.assistantMessage.toolSummary,
    );
  const stage = async () => (await db.select().from(tasks).where(eq(tasks.id, cover.id)))[0].stage;
  return { pm, project, client, cover, say, stage };
}

describe("the project chat acting for the PM", () => {
  it("moves a card at once, and only prepares a move to Completed", () =>
    rolledBack(async (db) => {
      const { pm, cover, say, stage } = await setup(db);

      const moved = await say("Move the cover to QA", { name: "update_card", args: { cardId: cover.id, stage: "review" } });
      expect(moved).toMatchObject([{ tool: "update_card", ok: true }]);
      expect(moved[0].detail).toContain("Moved");
      expect(await stage()).toBe("review");

      const [prepared] = await say("Mark it completed", {
        name: "update_card",
        args: { cardId: cover.id, stage: "completed" },
      });
      expect(prepared.proposalId).toBeTruthy();
      expect(await stage()).toBe("review");
      await decideProposal(db, pm, prepared.proposalId!, { decision: "approve" });
      expect(await stage()).toBe("completed");
    }));

  it("prepares an email and a call, and sends neither until confirmed", () =>
    rolledBack(async (db) => {
      const { pm, project, say } = await setup(db);

      const done = await say(
        "Email them that the draft is ready and have June call about status",
        { name: "propose_email", args: { bookId: project.id, subject: "Your draft", body: "Hello Ada, your draft is ready." } },
        { name: "propose_call", args: { bookId: project.id, flow: "status_update" } },
      );
      const [mail, call] = done;
      expect(mail.proposalId).toBeTruthy();
      expect(call.callId).toBeTruthy();
      expect(await db.select().from(emails)).toHaveLength(0);
      const [draft] = await db.select().from(agentProposals).where(eq(agentProposals.id, mail.proposalId!));
      expect(draft).toMatchObject({ status: "pending", payload: { kind: "email_draft", to: "author@example.invalid" } });
      const [held] = await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, call.callId!));
      expect(held.state).toBe("held");
      await changeScheduledCall(db, pm, held.id, { action: "release" }, NOW);
      const [released] = await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, held.id));
      expect(released).toMatchObject({ state: "queued", approvedById: pm.id });
    }));

  it("keeps an instruction for the agent", () =>
    rolledBack(async (db) => {
      const { client, say } = await setup(db);
      await say("Never chase them on Fridays", {
        name: "remember_instruction",
        args: { instruction: "Never chase this client on a Friday." },
      });
      expect((await getClientState(db, client.id)).instructions).toMatchObject([
        { text: "Never chase this client on a Friday." },
      ]);
    }));

  it("refuses another client's card, and what the person may not do", () =>
    rolledBack(async (db) => {
      const { project, client, say, stage } = await setup(db);
      const other = await addManagedProject(db, "Someone Else's Book");
      const theirs = await addClientWork(db, other.pm, other.project.id, { type: "cover", dueDate: "2026-11-20" });

      const before = await stage();
      const [{ stage: theirsBefore }] = await db.select().from(tasks).where(eq(tasks.id, theirs.id));
      const [refused] = await say("Move it", { name: "update_card", args: { cardId: theirs.id, stage: "review" } });
      expect(refused).toMatchObject({ ok: false });
      const [kept] = await db.select().from(tasks).where(eq(tasks.id, theirs.id));
      expect(kept.stage).toBe(theirsBefore);

      // Another PM may read this client, but the book is not theirs to email from.
      const stranger = await addStaff(db, "pm");
      const thread = await createAuditThread(db, stranger, { clientId: client.id }).catch(() => null);
      if (thread) {
        const { assistantMessage } = await askAuditThread(
          db,
          asks({ name: "propose_email", args: { bookId: project.id, subject: "Hi", body: "Hello." } }),
          stranger,
          thread.id,
          { message: "Email them" },
          { env: ENV, now: NOW },
        );
        expect(assistantMessage.toolSummary).toMatchObject([{ ok: false }]);
      }
      expect(await db.select().from(agentProposals)).toHaveLength(0);
      expect(await stage()).toBe(before);
    }));
});
