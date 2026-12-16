import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { agentProposals, aiHarnessRuns, clients, comments, emails } from "../src/db/schema";
import { setMaster, setMode } from "../src/server/ai/autopilot";
import {
  projectReadTools,
  runClientCommsSubagent,
  runInboundEmailPilot,
  runProgressPilot,
} from "../src/server/ai/harness";
import type { AiProvider, AiTurnRequest, AiTurnResponse } from "../src/server/ai/provider";
import { addComment } from "../src/server/comments";
import { createTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };
const NOW = new Date("2026-12-16T15:00:00Z");

function makeDualProvider(script: {
  coordinatorTurns: AiTurnResponse[];
  commsTurns?: AiTurnResponse[];
  rubricPass?: boolean;
}) {
  const coordinatorReqs: AiTurnRequest[] = [];
  const commsReqs: AiTurnRequest[] = [];
  let coordIdx = 0;
  let commsIdx = 0;

  const provider: AiProvider = {
    async generate() {
      return {
        text: JSON.stringify({ safe: script.rubricPass ?? true, reason: script.rubricPass === false ? "Too risky" : "OK" }),
        inputTokens: 40,
        outputTokens: 10,
      };
    },
    async generateTurn(request) {
      if (request.tools?.some((t) => t.name === "submit_client_email")) {
        commsReqs.push(structuredClone(request));
        const next = script.commsTurns?.[commsIdx++];
        if (!next) throw new Error(`Unexpected extra comms turn ${commsIdx}`);
        return next;
      }
      coordinatorReqs.push(structuredClone(request));
      const next = script.coordinatorTurns[coordIdx++];
      if (!next) throw new Error(`Unexpected extra coordinator turn ${coordIdx}`);
      return next;
    },
  };

  return { provider, coordinatorReqs, commsReqs };
}

describe("phase 2 ai harness pilot", () => {
  it("runs dual-zone inbound email pilot: reads email/thread, posts grounded comment, and isolates client_comms from staff secrets", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { pm, project, client } = await addManagedProject(db);
      const clientEmail = "author@example.invalid";
      await db.update(clients).set({ email: clientEmail }).where(eq(clients.id, client.id));
      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "card_changes", { mode: "auto" });
      await setMode(db, admin, "email_reply", { mode: "suggest" });

      const SECRET_INTERNAL_NOTE = "INTERNAL-ONLY-STAFF-SECRET-DO-NOT-LEAK";
      const task = await createTask(db, pm, project.id, {
        title: "Cover design",
        description: SECRET_INTERNAL_NOTE,
        priority: "high",
        estimatedHours: 3,
      });
      await addComment(db, pm, task.id, {
        body: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: `Staff discussion: ${SECRET_INTERNAL_NOTE}` }] }],
        },
      });

      const [mail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: clientEmail,
          subject: "Cover subtitle change",
          body: "Hi team, can we adjust the cover subtitle and when is the next check-in?",
          messageId: "<msg-1@example.invalid>",
          senderVerified: true,
          automatic: false,
          clientId: client.id,
          projectId: project.id,
          occurredAt: NOW,
        })
        .returning();

      const { provider, commsReqs } = makeDualProvider({
        coordinatorTurns: [
          {
            text: "",
            toolCalls: [{ id: "t1", name: "read_email", args: { emailId: mail.id } }],
            inputTokens: 100,
            cachedInputTokens: 20,
            outputTokens: 15,
          },
          {
            text: "",
            toolCalls: [{ id: "t2", name: "get_card_thread", args: { cardId: task.id } }],
            inputTokens: 120,
            cachedInputTokens: 60,
            outputTokens: 15,
          },
          {
            text: "",
            toolCalls: [
              {
                id: "t3",
                name: "comment_card",
                args: {
                  cardId: task.id,
                  message: "Client asked to adjust the cover subtitle in their email.",
                  mentions: ["owner", "pm"],
                  sources: [{ kind: "email", emailId: mail.id }],
                  rationale: "Keep cover feedback in the Cover design thread",
                  evidence: ["Email: Cover subtitle change"],
                },
              },
              {
                id: "t4",
                name: "draft_client_email",
                args: {
                  intent: "reply",
                  instruction: "Let the client know the team received their subtitle note.",
                },
              },
            ],
            inputTokens: 140,
            cachedInputTokens: 80,
            outputTokens: 30,
          },
          {
            text: "Commented on Cover design and queued a client reply draft.",
            toolCalls: [],
            inputTokens: 150,
            cachedInputTokens: 90,
            outputTokens: 15,
          },
        ],
        commsTurns: [
          {
            text: "",
            toolCalls: [
              {
                id: "c1",
                name: "submit_client_email",
                args: {
                  subject: "Re: Cover subtitle change",
                  body: "Hi! Thanks for sending that note over — our team has it for review.",
                  rationale: "Acknowledge client's cover subtitle email",
                },
              },
            ],
            inputTokens: 80,
            cachedInputTokens: 0,
            outputTokens: 20,
          },
          {
            text: "Queued email draft for approval.",
            toolCalls: [],
            inputTokens: 90,
            cachedInputTokens: 40,
            outputTokens: 10,
          },
        ],
      });

      const outcome = await runInboundEmailPilot(db, provider, CONFIG, mail.id, {
        env: { AI_ENABLED: "true", AI_AUTONOMY: "true" },
        now: NOW,
      });

      expect(outcome).toEqual({ status: "done", result: expect.anything() });

      // Verify grounded AI comment on the Cover design card
      const cardComments = await db.select().from(comments).where(eq(comments.taskId, task.id));
      const aiComment = cardComments.find((c) => c.authorType === "ai");
      expect(aiComment).toBeDefined();
      expect(aiComment?.sources).toEqual([
        expect.objectContaining({ kind: "email", emailId: mail.id }),
      ]);

      // Verify Client Comms sub-agent NEVER saw the internal staff secret
      expect(commsReqs.length).toBeGreaterThan(0);
      const allCommsPromptText = JSON.stringify(commsReqs);
      expect(allCommsPromptText).not.toContain(SECRET_INTERNAL_NOTE);

      // Verify both runs are logged in ai_harness_runs
      const runs = await db.select().from(aiHarnessRuns).where(eq(aiHarnessRuns.projectId, project.id));
      expect(runs.map((r) => r.agent).sort()).toEqual(["client_comms", "inbound_coordinator"]);
    }));

  it("self-corrects in client_comms when checkOutboundText rejects a forbidden phrase", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { project, client } = await addManagedProject(db);
      await db.update(clients).set({ email: "author@example.invalid" }).where(eq(clients.id, client.id));
      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "email_nudge", { mode: "suggest" });

      const { provider, commsReqs } = makeDualProvider({
        coordinatorTurns: [],
        commsTurns: [
          {
            text: "",
            toolCalls: [
              {
                id: "c1",
                name: "submit_client_email",
                args: {
                  subject: "Quick update",
                  body: "Hi, we guarantee bestseller sales and we will finish shortly!",
                  rationale: "First attempt with forbidden wording",
                },
              },
            ],
            inputTokens: 50,
            cachedInputTokens: 0,
            outputTokens: 20,
          },
          {
            text: "",
            toolCalls: [
              {
                id: "c2",
                name: "submit_client_email",
                args: {
                  subject: "Quick update",
                  body: "Hi! Just checking in on your project — let us know if you have any questions.",
                  rationale: "Clean rewrite after lint feedback",
                },
              },
            ],
            inputTokens: 70,
            cachedInputTokens: 30,
            outputTokens: 20,
          },
          {
            text: "Draft queued after self-correction.",
            toolCalls: [],
            inputTokens: 80,
            cachedInputTokens: 40,
            outputTokens: 10,
          },
        ],
      });

      const res = await runClientCommsSubagent(db, provider, CONFIG, {
        projectId: project.id,
        intent: "nudge",
        instruction: "Send a friendly check-in.",
        env: { AI_ENABLED: "true", AI_AUTONOMY: "true" },
        now: NOW,
      });

      expect(res.status).toBe("completed");
      expect(res.verdict).toBe("queue");
      expect(res.proposalId).toBeTruthy();
      expect(commsReqs[1].messages[2]).toMatchObject({
        role: "tool",
        results: [{ id: "c1", name: "submit_client_email", error: expect.stringContaining("Wording check failed") }],
      });
    }));

  it("forces unverified inbound emails into the human approval queue even on auto", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { pm, project, client } = await addManagedProject(db);
      const clientEmail = "author@example.invalid";
      await db.update(clients).set({ email: clientEmail }).where(eq(clients.id, client.id));
      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "card_changes", { mode: "auto" });

      const task = await createTask(db, pm, project.id, {
        title: "Editorial review",
        priority: "medium",
        estimatedHours: 2,
      });
      const [mail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: clientEmail,
          subject: "Unverified note",
          body: "Please delay editorial.",
          messageId: "<unverified-1@example.invalid>",
          senderVerified: false,
          automatic: false,
          clientId: client.id,
          projectId: project.id,
          occurredAt: NOW,
        })
        .returning();

      const { provider } = makeDualProvider({
        coordinatorTurns: [
          {
            text: "",
            toolCalls: [
              {
                id: "t1",
                name: "comment_card",
                args: {
                  cardId: task.id,
                  message: "Unverified email asked to delay editorial.",
                  mentions: ["pm"],
                  sources: [{ kind: "email", emailId: mail.id }],
                  rationale: "Queue for human verification",
                  evidence: ["Unverified email"],
                },
              },
            ],
            inputTokens: 90,
            cachedInputTokens: 0,
            outputTokens: 20,
          },
          {
            text: "Suggested comment for human review because sender is unverified.",
            toolCalls: [],
            inputTokens: 100,
            cachedInputTokens: 40,
            outputTokens: 10,
          },
        ],
      });

      const outcome = await runInboundEmailPilot(db, provider, CONFIG, mail.id, {
        env: { AI_ENABLED: "true", AI_AUTONOMY: "true" },
        now: NOW,
      });

      expect(outcome).toEqual({ status: "done", result: expect.anything() });
      // Must NOT auto-post; must sit in agent_proposals
      const cardComments = await db.select().from(comments).where(eq(comments.taskId, task.id));
      expect(cardComments.filter((c) => c.authorType === "ai")).toHaveLength(0);
      const proposals = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(proposals.some((p) => p.payload.kind === "card_comment" && p.status === "pending")).toBe(true);
    }));

  it("enforces strict cross-project isolation in projectReadTools", () =>
    rolledBack(async (db) => {
      const a = await addManagedProject(db);
      const b = await addManagedProject(db);

      const otherTask = await createTask(db, b.pm, b.project.id, {
        title: "Book B Secret Task",
        priority: "low",
        estimatedHours: 1,
      });
      const [otherEmail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: "bookb@example.invalid",
          subject: "Book B Secret Email",
          body: "Confidential Book B text",
          messageId: "<bookb@example.invalid>",
          senderVerified: true,
          automatic: false,
          clientId: b.client.id,
          projectId: b.project.id,
          occurredAt: NOW,
        })
        .returning();

      const tools = projectReadTools({ projectId: a.project.id });
      const readEmailTool = tools[0];
      const getCardTool = tools[3];
      const ctx = { db, runId: "r1", agent: "test", projectId: a.project.id, stepIndex: 1, now: NOW, env: {} };

      const emailRes = await readEmailTool.execute(ctx, { emailId: otherEmail.id });
      expect(emailRes.ok).toBe(false);
      expect(emailRes.error).toContain("not found");

      const cardRes = await getCardTool.execute(ctx, { cardId: otherTask.id });
      expect(cardRes.ok).toBe(false);
      expect(cardRes.error).toContain("not found");
    }));

  it("runs runProgressPilot and inspects book details before commenting", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { pm, project } = await addManagedProject(db);
      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "card_changes", { mode: "auto" });

      const task = await createTask(db, pm, project.id, {
        title: "Formatting",
        priority: "medium",
        estimatedHours: 2,
      });

      const { provider } = makeDualProvider({
        coordinatorTurns: [
          {
            text: "",
            toolCalls: [{ id: "p1", name: "get_book_details", args: {} }],
            inputTokens: 60,
            cachedInputTokens: 0,
            outputTokens: 10,
          },
          {
            text: "",
            toolCalls: [
              {
                id: "p2",
                name: "comment_card",
                args: {
                  cardId: task.id,
                  message: "Checked book details; formatting card is ready to proceed.",
                  mentions: ["owner"],
                  sources: [],
                  rationale: "Confirm metadata check",
                  evidence: ["Book details check"],
                },
              },
            ],
            inputTokens: 80,
            cachedInputTokens: 30,
            outputTokens: 20,
          },
          {
            text: "Updated formatting thread.",
            toolCalls: [],
            inputTokens: 90,
            cachedInputTokens: 40,
            outputTokens: 10,
          },
        ],
      });

      const outcome = await runProgressPilot(db, provider, CONFIG, project.id, {
        triggerSummary: "Brief updated",
        env: { AI_ENABLED: "true", AI_AUTONOMY: "true" },
        now: NOW,
      });

      expect(outcome).toEqual({ status: "done", result: expect.anything() });
      const cardComments = await db.select().from(comments).where(eq(comments.taskId, task.id));
      expect(cardComments.some((c) => c.authorType === "ai")).toBe(true);
    }));
});
