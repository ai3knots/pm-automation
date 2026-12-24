import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import {
  agentProposals,
  agentSessions,
  clients,
  handoffs,
  scheduledCalls,
  tasks,
} from "../src/db/schema";
import { createSession } from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { setMaster, setMode } from "../src/server/ai/autopilot";
import {
  type AnyHarnessTool,
  loadPlaybookTool,
  PLAYBOOK_NAMES,
  projectReadTools,
  projectWriteTools,
} from "../src/server/ai/harness";
import { updateLead } from "../src/server/leads";
import { updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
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

describe("playbooks and the per-book tools", () => {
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
      const head = await addStaff(db, "design_head");
      const designer = await addStaff(db, "production_member", { department: "cover_design", reportsToId: head.id });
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
      const targets = candRes.output?.targets as { candidates: { id: string }[] }[];
      expect(targets[0].candidates.map((c) => c.id)).toEqual([head.id]);

      const assignCard = findTool(writes, "assign_card");
      const give = (staffId: string) =>
        assignCard.execute(ctx, { cardId: cover.id, staffId, rationale: "Leads cover design.", evidence: ["Cover work"] });
      // Only the head: who on the team does it is the head's choice.
      expect((await give(designer.id)).error).toContain("who leads the department");
      const assignRes = await give(head.id);
      expect(assignRes.ok).toBe(true);
      expect(assignRes.verdict).toBe("execute");
      const [updatedCover] = await db.select().from(tasks).where(eq(tasks.id, cover.id));
      expect(updatedCover.assigneeId).toBe(head.id);

      // Once the head has it, or has handed it on, the AI leaves it alone.
      expect((await give(head.id)).error).toContain("the department head decides");
      await updateTask(db, head, cover.id, { ownerId: designer.id });
      expect((await give(head.id)).error).toContain("the department head decides");
      expect((await getCandidates.execute(ctx, {})).output?.targets).toEqual([]);

      // 2. The welcome call is the PM's to schedule: it is never offered, and queue_call refuses it.
      const getCallOptions = findTool(reads, "get_call_options");
      const callOptsRes = await getCallOptions.execute(ctx, {});
      expect(callOptsRes.ok).toBe(true);
      const opts = callOptsRes.output?.options as { flow: string }[];
      expect(opts.some((o) => o.flow === "welcome_call")).toBe(false);

      const queueCall = findTool(writes, "queue_call");
      const queuedCall = await queueCall.execute(ctx, {
        flow: "welcome_call",
        rationale: "Welcome call has not happened yet.",
        evidence: ["Book stage"],
      });
      expect(queuedCall.ok).toBe(false);
      expect(await db.select().from(scheduledCalls).where(eq(scheduledCalls.projectId, project.id))).toHaveLength(0);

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
});
