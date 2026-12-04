// What a voice agent may and may not do: one project per call, switches, consent,
// approval before anything changes, and a record of every attempt.
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import {
  agentEvents,
  agentSessions,
  concerns,
  consentEvents,
  tasks,
  timelineEntries,
} from "../src/db/schema";
import { type AgentFlow, AGENT_FLOWS } from "../src/lib/agent";
import type { StaffDto } from "../src/lib/domain";
import { redactTranscript } from "../src/lib/screen";
import { callTool } from "../src/server/agent/dispatch";
import { handleAgentRequest } from "../src/server/agent/http";
import { getInbox, getSessionDetail } from "../src/server/agent/inbox";
import { decideProposal } from "../src/server/agent/proposals";
import {
  changeSession,
  saveTranscript,
  startSimulatedSession,
  TRANSCRIPT_DAYS,
  createSession,
} from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { listBriefs, saveBrief } from "../src/server/briefs";
import { getClient } from "../src/server/clients";
import { getClientConsent, recordConsent } from "../src/server/consent";
import { getProjectHealth, raiseConcern } from "../src/server/health";
import { getMyWork } from "../src/server/my-work";
import { getProject, updateProject } from "../src/server/projects";
import { listClientSafeEntries } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const secret = "s".repeat(40);
const env = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: secret };
const agreed = { aiAccepted: true, recordingAccepted: true };

async function setUp(db: Db, flow: AgentFlow = "welcome_call", bookTitle = "Test Book") {
  const { pm, client, project } = await addManagedProject(db, bookTitle);
  const admin = await addStaff(db, "admin");
  for (const name of AGENT_FLOWS) await setFlowSwitch(db, admin, name, { enabled: true });
  const { sessionId, token } = await startSimulatedSession(
    db,
    admin,
    { projectId: project.id, flow },
    { env },
  );
  const call = (tool: string, input: unknown = {}) =>
    callTool(db, { token, tool, input }, { env });
  return { pm, admin, client, project, sessionId, token, call };
}

/** A call on which the client has agreed to carry on. */
async function openCall(db: Db, flow?: AgentFlow, bookTitle?: string) {
  const made = await setUp(db, flow, bookTitle);
  await made.call("record_consent", agreed);
  return made;
}

const events = (db: Db, sessionId: string) =>
  db
    .select()
    .from(agentEvents)
    .where(eq(agentEvents.sessionId, sessionId))
    .orderBy(agentEvents.sequence);

const tasksOf = (db: Db, projectId: string) =>
  db.select().from(tasks).where(eq(tasks.projectId, projectId));

const pending = async (db: Db, staff: StaffDto) => (await getInbox(db, staff, { env })).proposals;

describe("which project a call can reach", () => {
  it("is the one it was started for, whatever the agent sends", () =>
    rolledBack(async (db) => {
      const one = await openCall(db, "status_update", "The first book");
      const two = await addManagedProject(db, "Somebody else's secret book");
      const status = await one.call("get_status");
      expect(JSON.stringify(status)).toContain("The first book");
      expect(JSON.stringify(status)).not.toContain("secret book");

      await expect(one.call("get_status", { projectId: two.project.id })).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        one.call("log_open_question", { question: "When?", projectId: two.project.id }),
      ).rejects.toMatchObject({ status: 400 });
      expect(await tasksOf(db, two.project.id)).toHaveLength(0);
    }));

  it("needs the right token", () =>
    rolledBack(async (db) => {
      await openCall(db);
      for (const token of [null, "", "not-a-token"]) {
        await expect(
          callTool(db, { token, tool: "get_status", input: {} }, { env }),
        ).rejects.toMatchObject({ status: 401 });
      }
      const refused = (await db.select().from(agentEvents)).filter(
        (e) => e.sessionId === null && e.outcome === "refused",
      );
      expect(refused).toHaveLength(3);
    }));

  it("does not keep the token itself", () =>
    rolledBack(async (db) => {
      const { token, sessionId } = await setUp(db);
      const [row] = await db.select().from(agentSessions).where(eq(agentSessions.id, sessionId));
      expect(JSON.stringify(row)).not.toContain(token);
    }));

  it("stops working when the session runs out or ends", () =>
    rolledBack(async (db) => {
      const { token, call } = await openCall(db);
      const later = new Date(Date.now() + 31 * 60_000);
      await expect(
        callTool(db, { token, tool: "get_status", input: {} }, { env, now: later }),
      ).rejects.toMatchObject({ status: 401 });
      await call("end_call");
      await expect(call("get_status")).rejects.toMatchObject({ status: 401 });
    }));

  it("is stopped at once by a staff member", () =>
    rolledBack(async (db) => {
      const { pm, sessionId, call } = await openCall(db);
      await changeSession(db, pm, sessionId, { action: "stop" });
      await expect(call("get_status")).rejects.toMatchObject({ status: 401 });
    }));
});

describe("the switches", () => {
  it("are off until an admin turns them on", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      const start = () =>
        startSimulatedSession(db, admin, { projectId: project.id, flow: "status_update" }, { env });
      await expect(start()).rejects.toMatchObject({ status: 403 });
      await expect(
        setFlowSwitch(db, pm, "status_update", { enabled: true }),
      ).rejects.toMatchObject({ status: 403 });
      await setFlowSwitch(db, admin, "status_update", { enabled: true });
      await expect(start()).resolves.toHaveProperty("token");
    }));

  it("stop a call already running, and nothing is done", () =>
    rolledBack(async (db) => {
      const { admin, project, call, token } = await openCall(db);
      const ask = { question: "When is the next draft?" };
      await setFlowSwitch(db, admin, "welcome_call", { enabled: false });
      await expect(call("log_open_question", ask)).rejects.toMatchObject({ status: 403 });
      await setFlowSwitch(db, admin, "welcome_call", { enabled: true });
      for (const off of [{}, { AGENTS_ENABLED: "false" }]) {
        await expect(
          callTool(db, { token, tool: "log_open_question", input: ask }, { env: off }),
        ).rejects.toMatchObject({ status: 403 });
      }
      expect(await tasksOf(db, project.id)).toHaveLength(0);
    }));

  it("limit each kind of call to its own tools", () =>
    rolledBack(async (db) => {
      const { call } = await openCall(db, "status_update");
      await expect(
        call("propose_checkpoint", { rating: "green", reason: "Warm" }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(call("approve_deliverable")).rejects.toMatchObject({ status: 404 });
    }));

  it("only let an admin start a simulated call", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await expect(
        startSimulatedSession(db, pm, { projectId: project.id, flow: "welcome_call" }, { env }),
      ).rejects.toMatchObject({ status: 403 });
    }));
});

describe("consent", () => {
  it("comes before anything about the project", () =>
    rolledBack(async (db) => {
      const { call } = await setUp(db);
      await expect(call("get_status")).rejects.toMatchObject({ status: 403 });
      await call("record_consent", agreed);
      await expect(call("get_status")).resolves.toHaveProperty("book");
      await expect(call("record_consent", agreed)).rejects.toMatchObject({ status: 409 });
    }));

  it("ends the call and asks for a person when declined", () =>
    rolledBack(async (db) => {
      const { client, project, pm, call, sessionId } = await setUp(db);
      await expect(
        call("record_consent", { aiAccepted: true, recordingAccepted: false }),
      ).resolves.toEqual({ continue: false });
      await expect(call("get_status")).rejects.toMatchObject({ status: 401 });
      expect(await tasksOf(db, project.id)).toMatchObject([{ assigneeId: pm.id }]);
      const { session } = await getSessionDetail(db, pm, sessionId);
      expect(session).toMatchObject({ consent: "declined", endReason: "consent_declined" });
      const { current } = await getClientConsent(db, client.id);
      expect(current.find((c) => c.kind === "recording")?.latest).toMatchObject({
        granted: false,
        method: "on_call",
        recordedBy: "Voice agent, welcome call",
      });
    }));

  it("can be withdrawn, even during a call", () =>
    rolledBack(async (db) => {
      const { admin, pm, client, project, call } = await openCall(db);
      await recordConsent(db, pm, client.id, {
        kind: "ai_calls",
        granted: false,
        method: "email",
        evidence: "Wrote to say no more AI calls",
      });
      await expect(call("get_status")).rejects.toMatchObject({ status: 403 });
      await expect(
        startSimulatedSession(db, admin, { projectId: project.id, flow: "status_update" }, { env }),
      ).rejects.toMatchObject({ status: 409 });
      // Getting the caller to a person is always possible.
      await expect(call("transfer_to_human", { reason: "asked_for_person" })).resolves.toEqual({
        handedOver: true,
      });
    }));

  it("cannot be turned back on by the agent once the client has said no", () =>
    rolledBack(async (db) => {
      const { pm, client, call } = await setUp(db);
      await recordConsent(db, pm, client.id, {
        kind: "ai_calls",
        granted: false,
        method: "spoken_to_staff",
        evidence: "Said no on the phone",
      });
      await expect(call("record_consent", agreed)).rejects.toMatchObject({ status: 403 });
      const { current } = await getClientConsent(db, client.id);
      expect(current.find((c) => c.kind === "ai_calls")?.latest?.granted).toBe(false);
      await expect(call("end_call")).resolves.toEqual({ ended: true });
    }));

  it("is not given for a caller who has not been verified", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const { token } = await createSession(db, {
        projectId: project.id,
        flow: "status_update",
        mode: "phone",
        verification: "pending",
      });
      const call = (tool: string, input: unknown) =>
        callTool(db, { token, tool, input }, { env });
      await call("record_consent", agreed);
      await expect(call("get_status", {})).rejects.toMatchObject({ status: 403 });
    }));
});

describe("what an agent may do itself", () => {
  it("raises a concern, which only ever lowers health, and says to hand over", () =>
    rolledBack(async (db) => {
      const { pm, project, call } = await openCall(db);
      await expect(
        call("log_concern", { summary: "Says nobody replies", severity: "major" }),
      ).resolves.toEqual({ handOverToHuman: true });
      expect(await getProjectHealth(db, project.id)).toMatchObject({
        rating: "red",
        concerns: [{ source: "agent", ownerId: pm.id }],
      });
      const status = await call("get_status");
      expect(status).toMatchObject({ rules: { handOverToHuman: true } });
      expect(status).not.toHaveProperty("deliverables");
    }));

  it("leaves tasks for the PM and internal notes in its own name", () =>
    rolledBack(async (db) => {
      const { pm, project, call, sessionId } = await openCall(db, "status_update");
      await call("log_open_question", { question: "Can the cover be blue?" });
      await call("schedule_callback", { about: "the interior", preferredTime: "Friday morning" });
      await call("log_call_note", { summary: "Cheerful, asked about timing" });
      expect((await tasksOf(db, project.id)).map((t) => [t.title, t.assigneeId])).toEqual(
        expect.arrayContaining([
          ["Answer the client: Can the cover be blue?", pm.id],
          ["Call back: the interior (they asked for Friday morning)", pm.id],
        ]),
      );
      const entries = await db
        .select()
        .from(timelineEntries)
        .where(eq(timelineEntries.agentSessionId, sessionId));
      expect(entries.length).toBeGreaterThanOrEqual(4);
      expect(entries.every((e) => e.recordedByType === "agent" && !e.clientSafe)).toBe(true);
      const shown = await listTimeline(db, project.id);
      expect(shown.map((e) => e.recordedBy)).toContain("Voice agent, status update");
      expect(await listClientSafeEntries(db, project.id)).toHaveLength(0);
    }));

  it("never stores a password or a date of birth", () =>
    rolledBack(async (db) => {
      const { project, call, sessionId } = await openCall(db);
      for (const [tool, input] of [
        ["log_call_note", { summary: "Their password is hunter2" }],
        ["log_open_question", { question: "My date of birth is 4 May, is that needed?" }],
        ["log_concern", { summary: "Gave a card 4111 1111 1111 1111", severity: "minor" }],
        ["propose_client_update", { summary: "Login for KDP shared" }],
      ] as const) {
        await expect(call(tool, input)).rejects.toMatchObject({ status: 400 });
      }
      const kept = JSON.stringify([
        await tasksOf(db, project.id),
        await db.select().from(timelineEntries),
        await db.select().from(concerns).where(eq(concerns.projectId, project.id)),
        await events(db, sessionId),
      ]);
      for (const secretText of ["hunter2", "4 May", "4111", "KDP"]) {
        expect(kept).not.toContain(secretText);
      }
    }));
});

describe("suggestions", () => {
  it("change nothing until a person approves", () =>
    rolledBack(async (db) => {
      const { pm, client, project, call } = await openCall(db);
      await saveBrief(db, pm, project.id, "formatting_publishing", {
        answers: { citationNeeds: "None" },
      });
      await call("propose_answer", {
        briefType: "formatting_publishing",
        field: "spacingPreferences",
        value: "Generous margins",
      });
      await call("propose_correction", { target: "client", field: "phone", value: "555 0100" });
      await call("propose_correction", { target: "project", field: "genre", value: "Memoir" });
      await call("propose_checkpoint", { rating: "green", reason: "Goals are clear" });
      await call("propose_client_update", { summary: "We talked through the next step" });

      const state = async () => ({
        answers: (await listBriefs(db, project.id))[0].answers,
        phone: (await getClient(db, client.id)).phone,
        genre: (await getProject(db, project.id)).genre,
        rating: (await getProjectHealth(db, project.id)).rating,
        safe: (await listClientSafeEntries(db, project.id)).length,
      });
      const before = { answers: { citationNeeds: "None" }, phone: null, genre: null, rating: null, safe: 0 };
      expect(await state()).toEqual(before);

      const waiting = await pending(db, pm);
      expect(waiting).toHaveLength(5);
      expect((await getMyWork(db, pm)).proposals).toEqual([
        { projectId: project.id, bookTitle: "Test Book", count: 5 },
      ]);
      for (const proposal of waiting) {
        await decideProposal(db, pm, proposal.id, { decision: "approve" });
      }
      expect(await state()).toEqual({
        answers: { citationNeeds: "None", spacingPreferences: "Generous margins" },
        phone: "555 0100",
        genre: "Memoir",
        rating: "green",
        safe: 1,
      });
      expect((await getMyWork(db, pm)).proposals).toEqual([]);
      const timeline = await listTimeline(db, project.id);
      expect(
        timeline.filter((e) => e.summary.startsWith("Approved a voice agent suggestion")),
      ).toHaveLength(5);
    }));

  it("can be rejected, and are decided only once", () =>
    rolledBack(async (db) => {
      const { pm, project, call } = await openCall(db);
      await call("propose_correction", { target: "project", field: "bookTitle", value: "Other" });
      const [proposal] = await pending(db, pm);
      expect(proposal).toMatchObject({ current: "Test Book", proposed: "Other" });
      await decideProposal(db, pm, proposal.id, { decision: "reject" });
      expect((await getProject(db, project.id)).bookTitle).toBe("Test Book");
      await expect(
        decideProposal(db, pm, proposal.id, { decision: "approve" }),
      ).rejects.toMatchObject({ status: 409 });
    }));

  it("are decided by the project's PM or AM, or an admin", () =>
    rolledBack(async (db) => {
      const { admin, project, pm, call } = await openCall(db);
      await call("propose_correction", { target: "project", field: "genre", value: "Poetry" });
      const other = await addStaff(db, "pm");
      const [seen] = await pending(db, other);
      expect(seen.canDecide).toBe(false);
      await expect(
        decideProposal(db, other, seen.id, { decision: "approve" }),
      ).rejects.toMatchObject({ status: 403 });
      const am = await addStaff(db, "am");
      await updateProject(db, pm, project.id, { amId: am.id });
      expect((await pending(db, am))[0].canDecide).toBe(true);
      await decideProposal(db, admin, seen.id, { decision: "approve" });
      expect((await getProject(db, project.id)).genre).toBe("Poetry");
    }));

  it("can also be decided by an additional account manager", () =>
    rolledBack(async (db) => {
      const { project, pm, call } = await openCall(db);
      await call("propose_correction", { target: "project", field: "genre", value: "Poetry" });
      const primary = await addStaff(db, "am");
      const second = await addStaff(db, "am");
      await updateProject(db, pm, project.id, { amId: primary.id, additionalAmIds: [second.id] });
      const [seen] = await pending(db, second);
      expect(seen.canDecide).toBe(true);
      expect((await getMyWork(db, second)).proposals).toHaveLength(1);
      await decideProposal(db, second, seen.id, { decision: "approve" });
      expect((await getProject(db, project.id)).genre).toBe("Poetry");
    }));

  it("must be something the screens would accept", () =>
    rolledBack(async (db) => {
      const { pm, project, call } = await openCall(db);
      const answer = (field: string, value: unknown) =>
        call("propose_answer", { briefType: "formatting_publishing", field, value });
      await expect(answer("spacingPreferences", "Wide")).rejects.toMatchObject({ status: 409 });
      await saveBrief(db, pm, project.id, "formatting_publishing", {});
      await expect(answer("noSuchQuestion", "x")).rejects.toMatchObject({ status: 400 });
      await expect(answer("spacingPreferences", 4)).rejects.toMatchObject({ status: 400 });
      await expect(
        call("propose_correction", { target: "client", field: "email", value: "not an email" }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        call("propose_correction", { target: "project", field: "pmId", value: pm.id }),
      ).rejects.toMatchObject({ status: 400 });
      expect(await pending(db, pm)).toHaveLength(0);
    }));

  it("warn the approver about a claim in an update", () =>
    rolledBack(async (db) => {
      const { pm, call } = await openCall(db);
      await call("propose_client_update", { summary: "It is guaranteed to be a bestseller" });
      expect((await pending(db, pm))[0].caution).toContain("guarantee");
    }));
});

describe("the record of a call", () => {
  it("holds every attempt, allowed or refused, and why", () =>
    rolledBack(async (db) => {
      const { sessionId, call } = await setUp(db, "status_update");
      await call("get_status").catch(() => {});
      await call("record_consent", agreed);
      await call("get_status");
      await call("make_a_discount").catch(() => {});
      expect((await events(db, sessionId)).map((e) => [e.tool, e.outcome, e.detail])).toEqual([
        ["start_session", "allowed", expect.stringContaining("Started by")],
        ["get_status", "refused", "The caller has not yet agreed to carry on"],
        ["record_consent", "allowed", null],
        ["get_status", "allowed", null],
        ["unknown", "refused", "There is no such tool"],
      ]);
    }));

  it("cannot be rewritten, and neither can consent", () =>
    rolledBack(async (db) => {
      await openCall(db);
      for (const change of [
        () => db.update(agentEvents).set({ outcome: "allowed" }),
        () => db.delete(agentEvents),
        () => db.update(consentEvents).set({ granted: false }),
        () => db.delete(consentEvents),
        () => db.execute(sql`truncate table agent_events`),
      ]) {
        // Each in its own savepoint, so a refusal leaves the test usable.
        await expect(db.transaction(async () => change())).rejects.toThrow();
      }
    }));

  it("keeps a transcript without secrets, and only for a while", () =>
    rolledBack(async (db) => {
      const { pm, sessionId } = await openCall(db);
      await saveTranscript(db, sessionId, [
        { speaker: "agent", text: "How can I help?" },
        { speaker: "caller", text: "My password is hunter2" },
      ]);
      const kept = await getSessionDetail(db, pm, sessionId);
      expect(kept.transcript?.[0].text).toBe("How can I help?");
      expect(JSON.stringify(kept)).not.toContain("hunter2");
      const much = new Date(Date.now() + (TRANSCRIPT_DAYS + 1) * 24 * 60 * 60_000);
      expect((await getSessionDetail(db, pm, sessionId, much)).transcript).toBeNull();

      await saveTranscript(db, sessionId, [{ speaker: "agent", text: "Hello" }]);
      await changeSession(db, pm, sessionId, { action: "delete_transcript" });
      expect((await getSessionDetail(db, pm, sessionId)).transcript).toBeNull();
    }));

  it("drops the answer that follows a question about something private", () => {
    const lines = redactTranscript([
      { speaker: "agent", text: "What is your password?" },
      { speaker: "caller", text: "Sunshine2024" },
      { speaker: "caller", text: "Anyway, about the cover" },
    ]);
    expect(JSON.stringify(lines)).not.toContain("Sunshine2024");
    expect(lines[2].text).toBe("Anyway, about the cover");
  });

  it("shows on the timeline who acted", () =>
    rolledBack(async (db) => {
      const { pm, project } = await openCall(db);
      await raiseConcern(db, pm, project.id, { summary: "Slow", severity: "minor" });
      const who = (await listTimeline(db, project.id)).map((e) => e.recordedBy);
      expect(who).toContain("Voice agent, welcome call");
      expect(who).toContain(pm.name);
    }));
});

describe("the door for voice platforms", () => {
  const ask = (token: string | null, given: string | null, body?: string) =>
    new Request("http://crm.test/api/agent/tools/record_consent", {
      method: "POST",
      headers: {
        ...(given ? { "x-agent-secret": given } : {}),
        ...(token ? { "x-agent-session": token } : {}),
      },
      body: body ?? JSON.stringify(agreed),
    });

  it("opens only with the platform secret and a session token", () =>
    rolledBack(async (db) => {
      const { token } = await setUp(db);
      const send = (request: Request, using = env) =>
        handleAgentRequest(() => db, request, "record_consent", { env: using });
      expect((await send(ask(token, null))).status).toBe(401);
      expect((await send(ask(token, "x".repeat(40)))).status).toBe(401);
      // A short or missing secret on the server lets nobody in.
      expect((await send(ask(token, "short"), { ...env, AGENT_PLATFORM_SECRET: "short" })).status)
        .toBe(401);
      expect((await send(ask(token, secret), { AGENTS_ENABLED: "true" } as typeof env)).status)
        .toBe(401);
      expect((await send(ask(null, secret))).status).toBe(401);
      expect((await send(ask(token, secret, "{not json"))).status).toBe(400);
      const good = await send(ask(token, secret));
      expect(good.status).toBe(200);
      expect(await good.json()).toEqual({ result: { continue: true } });
    }));
});
