import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import {
  agentProposals,
  agentSessions,
  aiHarnessRuns,
  clients,
  emails,
  handoffs,
  scheduledCalls,
  tasks,
} from "../src/db/schema";
import { createSession } from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { setMaster, setMode } from "../src/server/ai/autopilot";
import {
  type AnyHarnessTool,
  getAutonomyReadiness,
  getHarnessRunDetail,
  listHarnessRuns,
  loadPlaybookTool,
  PLAYBOOK_NAMES,
  projectReadTools,
  projectWriteTools,
  runProjectCoordinator,
} from "../src/server/ai/harness";
import type { AiProvider, AiTurnRequest, AiTurnResponse } from "../src/server/ai/provider";
import { updateLead } from "../src/server/leads";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };
// Wednesday 2026-11-04 14:00 UTC (inside 09:00-18:00 business hours)
const NOW = new Date("2026-11-04T14:00:00Z");
const ENV = {
  AI_ENABLED: "true",
  AI_AUTONOMY: "true",
  BUSINESS_TIME_ZONE: "UTC",
  BUSINESS_HOURS: "09:00-18:00",
  CALL_HOURS: "09:00-18:00",
  AGENTS_ENABLED: "true",
  AGENT_PLATFORM_SECRET: "s".repeat(40),
};

function makeScriptedProvider(script: {
  coordinatorTurns: AiTurnResponse[];
  commsTurns?: AiTurnResponse[];
}) {
  const coordinatorReqs: AiTurnRequest[] = [];
  const commsReqs: AiTurnRequest[] = [];
  let coordIdx = 0;
  let commsIdx = 0;

  const provider: AiProvider = {
    async generate() {
      return { text: JSON.stringify({ safe: true, reason: "OK" }), inputTokens: 30, outputTokens: 10 };
    },
    async generateTurn(request) {
      if (request.tools?.some((t) => t.name === "submit_client_email")) {
        commsReqs.push(structuredClone(request));
        const next = script.commsTurns?.[commsIdx++];
        if (!next) throw new Error(`Unexpected comms turn ${commsIdx}`);
        return next;
      }
      coordinatorReqs.push(structuredClone(request));
      const next = script.coordinatorTurns[coordIdx++];
      if (!next) throw new Error(`Unexpected coordinator turn ${coordIdx}`);
      return next;
    },
  };

  return { provider, coordinatorReqs, commsReqs };
}

describe("phase 3 playbooks, expanded tools, coordinator, and trace observability", () => {
  it("loads every progressive-disclosure playbook markdown SOP on demand", async () => {
    const tool = loadPlaybookTool();
    for (const name of PLAYBOOK_NAMES) {
      const res = await tool.execute(
        {
          db: null as never,
          runId: "test",
          agent: "test",
          projectId: null,
          stepIndex: 0,
          now: NOW,
          env: ENV,
        },
        { name },
      );
      expect(res.ok).toBe(true);
      expect(res.output?.name).toBe(name);
      expect(typeof res.output?.content).toBe("string");
      expect((res.output?.content as string).length).toBeGreaterThan(100);
    }
    const invalid = tool.schema.safeParse({ name: "nonexistent-playbook" });
    expect(invalid.success).toBe(false);
  });

  it("supports get_candidates + assign_card, get_call_options + queue_call, flag_scope_issue, and propose_memory_note", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { pm, project, client } = await addManagedProject(db);
      const designer = await addStaff(db, "production_member", { department: "cover_design" });
      await updateLead(db, pm, client.id, { email: "author@example.invalid" });
      await db.update(clients).set({ timeZone: "UTC", phone: "+12075550101" }).where(eq(clients.id, client.id));
      await db.insert(handoffs).values({
        projectId: project.id,
        status: "confirmed",
        confirmedById: pm.id,
        confirmedAt: NOW,
      });
      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "assignment", { mode: "auto" });
      await setMode(db, admin, "call_queue", { mode: "suggest" });
      await setFlowSwitch(db, admin, "welcome_call", { enabled: true });

      const cover = await addClientWork(db, pm, project.id, { type: "cover", dueDate: "2026-11-20" });
      const { session } = await createSession(db, {
        projectId: project.id,
        flow: "status_update",
        mode: "phone",
        verification: "verified",
        now: new Date(NOW.getTime() - 3_600_000),
      });
      await db
        .update(agentSessions)
        .set({
          endedAt: new Date(NOW.getTime() - 1_800_000),
          endReason: "completed",
          transcript: [
            { speaker: "agent", text: "Hi, it is June calling about your cover." },
            { speaker: "caller", text: "Thanks! I prefer morning emails rather than afternoon calls." },
          ],
        })
        .where(eq(agentSessions.id, session.id));

      const reads = projectReadTools({ projectId: project.id });
      const writes = projectWriteTools({ projectId: project.id, pmId: pm.id, amId: null });
      const findTool = (list: readonly AnyHarnessTool[], name: string) =>
        list.find((t) => t.name === name)!;
      const ctx = { db, runId: "r1", agent: "test", projectId: project.id, stepIndex: 0, now: NOW, env: ENV };

      // 1. get_candidates -> assign_card
      const getCandidates = findTool(reads, "get_candidates");
      const candRes = await getCandidates.execute(ctx, { cardId: cover.id });
      expect(candRes.ok).toBe(true);
      const candidates = candRes.output?.candidates as { id: string }[];
      expect(candidates.some((c) => c.id === designer.id)).toBe(true);

      const assignCard = findTool(writes, "assign_card");
      const assignRes = await assignCard.execute(ctx, {
        cardId: cover.id,
        staffId: designer.id,
        rationale: "Design specialist with open capacity.",
        evidence: ["Cover work"],
      });
      expect(assignRes.ok).toBe(true);
      expect(assignRes.verdict).toBe("execute");
      const [updatedCover] = await db.select().from(tasks).where(eq(tasks.id, cover.id));
      expect(updatedCover.assigneeId).toBe(designer.id);

      // 2. get_call_options -> queue_call (held in suggest mode)
      const getCallOptions = findTool(reads, "get_call_options");
      const callOptsRes = await getCallOptions.execute(ctx, {});
      expect(callOptsRes.ok).toBe(true);
      const opts = callOptsRes.output?.options as { flow: string }[];
      expect(opts.some((o) => o.flow === "welcome_call")).toBe(true);

      const queueCall = findTool(writes, "queue_call");
      const queuedCall = await queueCall.execute(ctx, {
        flow: "welcome_call",
        rationale: "Welcome call has not happened yet.",
        evidence: ["Book stage"],
      });
      expect(queuedCall.ok).toBe(true);
      expect(queuedCall.verdict).toBe("queue");
      const calls = await db.select().from(scheduledCalls).where(eq(scheduledCalls.projectId, project.id));
      expect(calls).toHaveLength(1);
      expect(calls[0].state).toBe("held");

      // 3. flag_scope_issue + deduplication
      const flagIssue = findTool(writes, "flag_scope_issue");
      const flag1 = await flagIssue.execute(ctx, {
        flagKind: "contradiction",
        title: "Manuscript status mismatch",
        detail: "Handoff says complete while brief says outline only.",
        severity: "medium",
        evidence: ["Handoff", "Editorial brief"],
      });
      expect(flag1.ok).toBe(true);
      const flag2 = await flagIssue.execute(ctx, {
        flagKind: "contradiction",
        title: "Manuscript status mismatch",
        detail: "Duplicate flag.",
        severity: "medium",
        evidence: ["Handoff"],
      });
      expect(flag2.ok).toBe(false);
      expect(flag2.verdict).toBe("drop");

      // 4. get_call_transcript + propose_memory_note (rejects bad notes, queues valid note)
      const getTranscript = findTool(reads, "get_call_transcript");
      const trRes = await getTranscript.execute(ctx, { sessionId: session.id });
      expect(trRes.ok).toBe(true);
      expect(String(trRes.output?.transcript)).toContain("morning emails");

      const proposeNote = findTool(writes, "propose_memory_note");
      const badNote = await proposeNote.execute(ctx, {
        sessionId: session.id,
        note: "The client was promised a full refund.",
        evidence: "Call",
      });
      expect(badNote.ok).toBe(false);
      expect(badNote.verdict).toBe("drop");

      const goodNote = await proposeNote.execute(ctx, {
        sessionId: session.id,
        note: "The client prefers morning emails rather than afternoon calls.",
        evidence: "Call transcript",
      });
      expect(goodNote.ok).toBe(true);
      expect(goodNote.verdict).toBe("queue");

      const proposals = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(proposals.some((p) => p.payload.kind === "scope_flag")).toBe(true);
      expect(proposals.some((p) => p.payload.kind === "memory_note")).toBe(true);
    }));

  it("coalesces project triggers into one unified coordinator run, skips unchanged state, and populates trace & readiness UI queries", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { pm, project, client } = await addManagedProject(db);
      await db.update(clients).set({ email: "author@example.invalid", timeZone: "UTC" }).where(eq(clients.id, client.id));
      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "card_changes", { mode: "auto" });
      await setMode(db, admin, "email_reply", { mode: "suggest" });

      const cover = await addClientWork(db, pm, project.id, { type: "cover", dueDate: "2026-11-20" });
      const coordNow = new Date(Date.now() + 60_000);
      const [mail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: "author@example.invalid",
          subject: "Cover check",
          body: "Hi team, just checking on the cover concept status.",
          messageId: "<coord-mail@example.invalid>",
          senderVerified: true,
          automatic: false,
          projectId: project.id,
          occurredAt: new Date(coordNow.getTime() - 15 * 60_000),
        })
        .returning();

      const { provider, coordinatorReqs, commsReqs } = makeScriptedProvider({
        coordinatorTurns: [
          {
            text: "",
            toolCalls: [
              { id: "c1", name: "load_playbook", args: { name: "inbound-email-triage" } },
              { id: "c2", name: "read_email", args: { emailId: mail.id } },
            ],
            inputTokens: 1000,
            cachedInputTokens: 600,
            outputTokens: 50,
          },
          {
            text: "",
            toolCalls: [
              {
                id: "c3",
                name: "comment_card",
                args: {
                  cardId: cover.id,
                  message: "Client asked for an update on the cover concept.",
                  mentions: ["owner"],
                  sources: [{ kind: "email", emailId: mail.id }],
                  rationale: "Inbound status question belongs on cover card",
                  evidence: ["Email Cover check"],
                },
              },
              {
                id: "c4",
                name: "draft_client_email",
                args: {
                  intent: "reply",
                  instruction: "Confirm cover work is in progress and team will follow up with an update.",
                },
              },
            ],
            inputTokens: 1200,
            cachedInputTokens: 800,
            outputTokens: 80,
          },
          {
            text: "Loaded triage playbook, commented on Cover design, and queued a client reply.",
            toolCalls: [],
            inputTokens: 1300,
            cachedInputTokens: 900,
            outputTokens: 40,
          },
        ],
        commsTurns: [
          {
            text: "",
            toolCalls: [
              {
                id: "m1",
                name: "submit_client_email",
                args: {
                  subject: "Re: Cover check",
                  body: "Hello Ada,\n\nYour cover concept is currently with our team, and we will share an update with you shortly.",
                  rationale: "Polite status reply",
                },
              },
            ],
            inputTokens: 400,
            cachedInputTokens: 0,
            outputTokens: 60,
          },
          {
            text: "Queued reply.",
            toolCalls: [],
            inputTokens: 420,
            cachedInputTokens: 0,
            outputTokens: 20,
          },
        ],
      });

      const first = await runProjectCoordinator(db, provider, CONFIG, project.id, {
        now: coordNow,
        env: ENV,
      });
      expect(first.status).toBe("done");
      expect(coordinatorReqs).toHaveLength(3);
      expect(commsReqs).toHaveLength(2);

      // Second run with no new changes skips without calling the model again.
      const second = await runProjectCoordinator(db, provider, CONFIG, project.id, {
        now: new Date(coordNow.getTime() + 60_000),
        env: ENV,
      });
      expect(second.status).toBe("skipped");
      expect(coordinatorReqs).toHaveLength(3);

      // Trace & autonomy readiness queries work end-to-end.
      const runs = await listHarnessRuns(db, { projectId: project.id });
      const coordRun = runs.find((r) => r.agent === "project_coordinator");
      expect(coordRun).toBeDefined();
      expect(coordRun?.status).toBe("completed");
      expect(coordRun?.toolCallCount).toBe(4);
      expect(coordRun?.cacheHitPct).toBeGreaterThan(0);

      const detail = await getHarnessRunDetail(db, coordRun!.id);
      expect(detail.steps.some((s) => s.toolName === "load_playbook")).toBe(true);
      expect(detail.steps.some((s) => s.toolName === "comment_card")).toBe(true);

      const readiness = await getAutonomyReadiness(db, NOW);
      expect(readiness.harnessRuns7d).toBeGreaterThanOrEqual(2);
      expect(readiness.cacheHitPct7d).toBeGreaterThan(0);
      expect(readiness.kinds.find((k) => k.kind === "card_changes")?.mode).toBe("auto");

      // DB row recorded
      const [dbRun] = await db.select().from(aiHarnessRuns).where(eq(aiHarnessRuns.id, coordRun!.id));
      expect(dbRun.stepsUsed).toBe(3);
    }));
});
