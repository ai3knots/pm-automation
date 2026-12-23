// What a voice agent may and may not do: one project per call, switches, who may be
// called, approval before anything changes, and a record of every attempt.
import { and, eq, isNull, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import {
  agentEvents,
  agentProposals,
  agentSessions,
  concerns,
  discoveryNotes,
  handoffs,
  taskMembers,
  tasks,
  timelineEntries,
} from "../src/db/schema";
import { type AgentContext, type AgentFlow, AGENT_FLOWS } from "../src/lib/agent";
import { EXPECTATION_POINTS, transcriptCriteria } from "../src/lib/call-review";
import type { StaffDto } from "../src/lib/domain";
import { redactTranscript } from "../src/lib/screen";
import { callTool } from "../src/server/agent/dispatch";
import { handleAgentRequest } from "../src/server/agent/http";
import { getSessionDetail } from "../src/server/agent/console";
import { listComments } from "../src/server/comments";
import { decideProposal, listProposals } from "../src/server/agent/proposals";
import { callReadiness } from "../src/server/agent/readiness";
import { awaitingAnalysis, recordAnalysis } from "../src/server/agent/report";
import {
  changeSession,
  saveTranscript,
  startPhoneSession,
  startSimulatedSession,
  TRANSCRIPT_DAYS,
  createSession,
} from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { listBriefs, saveBrief } from "../src/server/briefs";
import { getClientWork } from "../src/server/client-tasks";
import { getDoNotCall, setDoNotCall } from "../src/server/do-not-call";
import { approveSpokenPromises, saveHandoff } from "../src/server/handoff";
import { getProjectHealth, raiseConcern } from "../src/server/health";
import { getClient, updateLead } from "../src/server/leads";
import { getProject, updateProject } from "../src/server/projects";
import { listClientSafeEntries } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { addManagedProject, addStaff, readyForWelcome, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const secret = "s".repeat(40);
const env = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: secret };

async function setUp(db: Db, flow: AgentFlow = "welcome_call", bookTitle = "Test Book") {
  const { pm, client, project } = await addManagedProject(db, bookTitle);
  const admin = await addStaff(db, "admin");
  for (const name of AGENT_FLOWS) await setFlowSwitch(db, admin, name, { enabled: true });
  if (flow === "welcome_call") await readyForWelcome(db, pm, project.id);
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

const events = (db: Db, sessionId: string) =>
  db
    .select()
    .from(agentEvents)
    .where(eq(agentEvents.sessionId, sessionId))
    .orderBy(agentEvents.sequence);

/** The cards made for staff, leaving out client-facing tasks. */
const tasksOf = (db: Db, projectId: string) =>
  db.select().from(tasks).where(and(eq(tasks.projectId, projectId), isNull(tasks.clientType)));

const pending = (db: Db, staff: StaffDto) => listProposals(db, staff, eq(agentProposals.status, "pending"));

describe("which project a call can reach", () => {
  it("is the one it was started for, whatever the agent sends", () =>
    rolledBack(async (db) => {
      const one = await setUp(db, "status_update", "The first book");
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
      await setUp(db);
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
      const { token, call } = await setUp(db);
      const later = new Date(Date.now() + 31 * 60_000);
      await expect(
        callTool(db, { token, tool: "get_status", input: {} }, { env, now: later }),
      ).rejects.toMatchObject({ status: 401 });
      await call("end_call");
      await expect(call("get_status")).rejects.toMatchObject({ status: 401 });
    }));

  it("still takes a note that arrives just after the agent closes the call, and no later", () =>
    rolledBack(async (db) => {
      const { pm, project, sessionId, token, call } = await setUp(db);
      await call("end_call");
      await call("log_call_note", { summary: "Asked about the cover" });
      await call("propose_checkpoint", { rating: "green", reason: "Pleased" });

      // The write-up and its card are made again with what came late.
      const { report } = await getSessionDetail(db, pm, sessionId);
      expect(report?.digest).toContain("Asked about the cover");
      expect(report?.digest).not.toContain("Review the welcome call");
      expect(report?.checks.find((c) => c.key === "checkpoint")?.result).toBe("pass");
      const [card] = await tasksOf(db, project.id);
      expect(card.description).toContain("Asked about the cover");

      const later = new Date(Date.now() + 31_000);
      await expect(
        callTool(db, { token, tool: "log_call_note", input: { summary: "Too late" } }, { env, now: later }),
      ).rejects.toMatchObject({ status: 401 });
    }));

  it("is stopped at once by a staff member", () =>
    rolledBack(async (db) => {
      const { pm, sessionId, call } = await setUp(db);
      await changeSession(db, pm, sessionId, { action: "stop" });
      await expect(call("get_status")).rejects.toMatchObject({ status: 401 });
      await expect(call("log_call_note", { summary: "After" })).rejects.toMatchObject({ status: 401 });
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
      const { admin, project, call, token } = await setUp(db);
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
      const { call } = await setUp(db, "status_update");
      await expect(
        call("propose_checkpoint", { rating: "green", reason: "Warm" }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(call("approve_deliverable")).rejects.toMatchObject({ status: 404 });
    }));

  it("only let an admin or the project's own PM or account manager start a simulated call", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const outsider = await addStaff(db, "pm");
      await expect(
        startSimulatedSession(db, outsider, { projectId: project.id, flow: "welcome_call" }, { env }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        startSimulatedSession(db, pm, { projectId: project.id, flow: "welcome_call" }, { env }),
      ).resolves.toHaveProperty("token");
    }));
});

describe("who may be called", () => {
  const begin = (db: Db, admin: StaffDto, projectId: string, flow: AgentFlow = "status_update") =>
    startSimulatedSession(db, admin, { projectId, flow }, { env });

  it("is not asked for consent first: a call starts straight on the project", () =>
    rolledBack(async (db) => {
      const { call } = await setUp(db);
      await expect(call("get_status")).resolves.toHaveProperty("book");
      await expect(call("record_consent", {})).rejects.toMatchObject({ status: 404 });
    }));

  it("is handed to a person when they would rather not talk with AI, and blocks nothing", () =>
    rolledBack(async (db) => {
      const { admin, client, project, pm, call, sessionId } = await setUp(db, "status_update");
      await call("transfer_to_human", { reason: "no_ai", preferredTime: "Friday" });
      await expect(call("get_status")).rejects.toMatchObject({ status: 401 });
      expect(await tasksOf(db, project.id)).toMatchObject([
        { assigneeId: pm.id, title: expect.stringContaining("they asked for Friday") },
      ]);
      const { session } = await getSessionDetail(db, pm, sessionId);
      expect(session.endReason).toBe("handed_over");
      expect((await getDoNotCall(db, client.id)).on).toBe(false);
      await expect(begin(db, admin, project.id)).resolves.toHaveProperty("token");
    }));

  it("can ask not to be called again, which only staff undo", () =>
    rolledBack(async (db) => {
      const { admin, client, project, pm, call } = await setUp(db);
      await expect(call("flag_do_not_call")).resolves.toEqual({ doNotCall: true });
      await call("flag_do_not_call");
      // The call in hand can still be finished off.
      await call("log_call_note", { summary: "Asked us to stop calling" });
      expect(await getDoNotCall(db, client.id)).toMatchObject({
        on: true,
        by: "the client, on a welcome call",
      });
      expect(await tasksOf(db, project.id)).toHaveLength(1);
      await expect(begin(db, admin, project.id)).rejects.toThrow("Do not call");
      await setDoNotCall(db, pm, client.id, { on: false });
      await expect(begin(db, admin, project.id)).resolves.toHaveProperty("token");
      await setDoNotCall(db, pm, client.id, { on: true });
      expect(await getDoNotCall(db, client.id)).toMatchObject({ on: true, by: pm.name });
    }));

  it("is not rung while the account needs a person", () =>
    rolledBack(async (db) => {
      const { admin, project, pm } = await setUp(db);
      await raiseConcern(db, pm, project.id, { summary: "Unhappy", severity: "major" });
      for (const flow of AGENT_FLOWS) {
        await expect(begin(db, admin, project.id, flow)).rejects.toThrow("A person should call");
      }
    }));

  it("is not welcomed until the team has done its homework", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      for (const flow of AGENT_FLOWS) await setFlowSwitch(db, admin, flow, { enabled: true });
      const missing = async () =>
        (await callReadiness(db, project.id, "welcome_call")).checks
          .filter((c) => !c.ok)
          .map((c) => c.label);

      expect(await missing()).toEqual(["Handoff confirmed"]);
      await expect(begin(db, admin, project.id, "welcome_call")).rejects.toThrow(
        "Confirm the handoff first",
      );
      await expect(begin(db, admin, project.id)).resolves.toHaveProperty("token");
      // A card with no date is shown, but the work is dated after the call.
      await addClientWork(db, pm, project.id, { type: "editorial_review" });
      expect(await missing()).toEqual(["Handoff confirmed"]);
      const dates = (await callReadiness(db, project.id, "welcome_call")).checks.find((c) => c.label === "First dates set");
      expect(dates).toMatchObject({ ok: true, detail: expect.stringContaining("None yet for the") as unknown });

      await readyForWelcome(db, pm, project.id);
      expect(await missing()).toEqual([]);

      const promises = ["A call every other week"];
      await saveHandoff(db, pm, project.id, { promises });
      expect(await missing()).toContain("Every sales promise decided");
      // Deciding that none may be repeated is a decision too.
      await approveSpokenPromises(db, pm, project.id, { promises: [] });
      expect(await missing()).not.toContain("Every sales promise decided");

      // The cover form is shown, but does not hold the call up.
      const cover = async () =>
        (await callReadiness(db, project.id, "welcome_call")).checks.find((c) => c.label === "Cover form");
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent" });
      expect(await missing()).not.toContain("Cover form");
      expect(await cover()).toMatchObject({ ok: true, detail: expect.stringContaining("Not in yet") as unknown });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      expect(await cover()).toMatchObject({ ok: true, detail: "Received" });
    }));

  it("is rung only on the number on their record, and only by an admin or the project's own team", () =>
    rolledBack(async (db) => {
      const { admin, pm, client, project } = await setUp(db, "status_update");
      const ring = (to: string, actor = admin) =>
        startPhoneSession(db, actor, { projectId: project.id, flow: "status_update" }, to, { env });

      await expect(ring("+1 202 555 0199")).rejects.toThrow("not the number");
      await updateLead(db, admin, client.id, { phone: "+1 (202) 555-0199" });
      await expect(ring("202 555 0199")).rejects.toMatchObject({ status: 400 });
      await expect(ring("+12025550100")).rejects.toThrow("not the number");
      // Staff not on the project may not ring; its PM and account managers may.
      const outsider = await addStaff(db, "pm");
      await expect(ring("+12025550199", outsider)).rejects.toMatchObject({ status: 403 });
      await expect(ring("+12025550199", pm)).resolves.toHaveProperty("token");
      const primary = await addStaff(db, "am");
      const second = await addStaff(db, "am");
      await updateProject(db, pm, project.id, { amId: primary.id, additionalAmIds: [second.id] });
      for (const am of [primary, second]) await expect(ring("+12025550199", am)).resolves.toHaveProperty("token");

      const { sessionId, token, number } = await ring("+12025550199");
      expect(number).toBe("+12025550199");
      const { session } = await getSessionDetail(db, pm, sessionId);
      expect(session.mode).toBe("phone");
      await expect(
        callTool(db, { token, tool: "get_status", input: {} }, { env }),
      ).resolves.toHaveProperty("book");

      const listed = (CALL_ALLOWLIST: string) =>
        startPhoneSession(db, admin, { projectId: project.id, flow: "status_update" }, "+12025550199", {
          env: { ...env, CALL_ALLOWLIST },
        });
      await expect(listed("+12025550142")).rejects.toThrow("not on CALL_ALLOWLIST");
      await expect(listed("+12025550142, +1 (202) 555-0199")).resolves.toHaveProperty("token");

      await setDoNotCall(db, pm, client.id, { on: true });
      await expect(ring("+12025550199")).rejects.toThrow("Do not call");
    }));

  it("is not the only bar: an unverified caller hears nothing", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const { token } = await createSession(db, {
        projectId: project.id,
        flow: "status_update",
        mode: "phone",
        verification: "pending",
      });
      await expect(
        callTool(db, { token, tool: "get_status", input: {} }, { env }),
      ).rejects.toMatchObject({ status: 403 });
    }));
});

describe("what an agent may do itself", () => {
  it("raises a concern, which only ever lowers health, and then stops the agenda", () =>
    rolledBack(async (db) => {
      const { pm, project, call } = await setUp(db);
      await expect(
        call("log_concern", { summary: "Says nobody replies", severity: "major" }),
      ).resolves.toEqual({ logged: true, needsPerson: true, offerCallback: true });
      expect(await getProjectHealth(db, project.id)).toMatchObject({
        rating: "red",
        concerns: [{ source: "agent", ownerId: pm.id }],
      });
      const status = await call("get_status");
      expect(status).toMatchObject({ rules: { needsPerson: true } });
      expect(status).not.toHaveProperty("deliverables");
      for (const [tool, input] of [
        ["propose_client_update", { summary: "All going well" }],
        ["log_discovery", { kind: "answer", topic: "success", text: "A shelf" }],
      ] as const) {
        await expect(call(tool, input)).rejects.toMatchObject({ status: 409 });
      }
      // A person can still be asked for.
      await expect(call("schedule_callback", { about: "the delay" })).resolves.toEqual({
        logged: true,
      });
    }));

  it("keeps a long question whole, under a short card title", () =>
    rolledBack(async (db) => {
      const { project, call } = await setUp(db, "status_update");
      const question = `Could the team look again at the cover, ${"because the boat on the right feels too busy ".repeat(6).trim()}?`;
      await expect(call("log_open_question", { question, forClient: "Whether your cover can be simplified" })).resolves.toEqual({
        logged: true,
      });
      const [card] = (await tasksOf(db, project.id)).filter((t) => t.title.startsWith("Answer the client: "));
      expect(card.title.length).toBeLessThanOrEqual("Answer the client: ".length + 150);
      expect(card.title.endsWith("…")).toBe(true);
      expect(card.description).toContain("In the summary to the client: Whether your cover can be simplified");
      expect(card.description).toContain(question);
    }));

  it("leaves tasks for the PM and internal notes in its own name", () =>
    rolledBack(async (db) => {
      const { pm, project, call, sessionId } = await setUp(db, "status_update");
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
      expect(entries.length).toBeGreaterThanOrEqual(3);
      expect(entries.every((e) => e.recordedByType === "agent" && !e.clientSafe)).toBe(true);
      const shown = await listTimeline(db, project.id);
      expect(shown.map((e) => e.recordedBy)).toContain("Voice agent, status update");
      expect(await listClientSafeEntries(db, project.id)).toHaveLength(0);
    }));

  it("never stores a password or a date of birth", () =>
    rolledBack(async (db) => {
      const { project, call, sessionId } = await setUp(db);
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
      for (const secretText of ["hunter2", "4 May", "4111 1111", "KDP"]) {
        expect(kept).not.toContain(secretText);
      }
    }));
});

describe("who a follow-up is for", () => {
  it("is the project manager unless it is for the account manager", () =>
    rolledBack(async (db) => {
      const { pm, project, call } = await setUp(db, "status_update");
      const am = await addStaff(db, "am");
      await updateProject(db, pm, project.id, { amId: am.id });
      await call("log_open_question", { question: "What would an audiobook cost?", for: "account_manager" });
      await call("schedule_callback", { about: "the files", for: "project_manager" });
      expect((await tasksOf(db, project.id)).map((t) => t.assigneeId).sort()).toEqual(
        [am.id, pm.id].sort(),
      );
    }));

  it("is a retry after one voicemail, and a person after two", () =>
    rolledBack(async (db) => {
      const { admin, project, call } = await setUp(db, "status_update");
      await call("log_voicemail");
      await expect(call("get_status")).rejects.toMatchObject({ status: 401 });
      const { token } = await startSimulatedSession(
        db,
        admin,
        { projectId: project.id, flow: "status_update" },
        { env },
      );
      await callTool(db, { token, tool: "log_voicemail", input: {} }, { env });
      expect((await tasksOf(db, project.id)).map((t) => t.title).sort()).toEqual([
        "Voicemail left again: please reach them yourself",
        "Voicemail left: try them again within the next business day",
      ]);
    }));
});

describe("what a call learns", () => {
  it("saves the days, hours and language a client gives, straight to the handoff", () =>
    rolledBack(async (db) => {
      const { project, call } = await setUp(db);
      await call("log_contact_window", { days: "Mon, Wed and weekends", hours: "after 5 in the evening" });
      await call("log_contact_window", { language: "Spanish" });
      const [row] = await db.select().from(handoffs).where(eq(handoffs.projectId, project.id));
      expect(row).toMatchObject({
        contactDays: ["mon", "wed", "sat", "sun"],
        contactHours: "after 5 in the evening",
        language: "Spanish",
      });
      await expect(call("log_contact_window", { days: "someday" })).rejects.toMatchObject({ status: 400 });
      await expect(call("log_contact_window", {})).rejects.toMatchObject({ status: 400 });
      await expect(call("log_contact_window", { hours: "my password is trapdoor99" })).rejects.toMatchObject({ status: 400 });
    }));

  it("is given back on the next one, except interest in a service", () =>
    rolledBack(async (db) => {
      const { project, call } = await setUp(db);
      await call("log_discovery", { kind: "answer", topic: "series", text: "Planning three books" });
      await call("log_discovery", { kind: "interest", topic: "website_social", text: "Asked about a website" });
      const status = (await call("get_status")) as AgentContext;
      expect(status.knownAnswers).toEqual([
        { topic: "More books or a series", answer: "Planning three books" },
      ]);
      expect(
        await db.select().from(discoveryNotes).where(eq(discoveryNotes.projectId, project.id)),
      ).toHaveLength(2);
    }));

  it("saves a note once when the agent logs it again on the same call", () =>
    rolledBack(async (db) => {
      const { project, call } = await setUp(db);
      await call("log_discovery", { kind: "answer", topic: "series", text: "Planning a sequel" });
      await call("log_discovery", { kind: "answer", topic: "series", text: "planning a  sequel." });
      await call("log_discovery", { kind: "answer", topic: "series", text: "Planning a trilogy" });
      await call("log_discovery", { kind: "interest", topic: "series", text: "Planning a sequel" });
      const notes = await db.select().from(discoveryNotes).where(eq(discoveryNotes.projectId, project.id));
      expect(notes.map((n) => `${n.kind}: ${n.text}`).sort()).toEqual([
        "answer: Planning a sequel",
        "answer: Planning a trilogy",
        "interest: Planning a sequel",
      ]);
    }));

  it("keeps only its latest suggestion about one thing", () =>
    rolledBack(async (db) => {
      const { pm, call } = await setUp(db);
      const contact = (value: string) =>
        call("propose_correction", { target: "client", field: "preferredChannel", value });
      await contact("Email, evenings");
      await contact("Email, after 6 PM");
      await call("propose_correction", { target: "client", field: "phone", value: "+12025550142" });
      await call("propose_checkpoint", { rating: "green", reason: "Pleased" });
      await call("propose_checkpoint", { rating: "yellow", reason: "Had second thoughts" });
      const waiting = await pending(db, pm);
      expect(waiting.map((p) => p.proposed).sort()).toEqual([
        "+12025550142",
        "Email, after 6 PM",
        "Had second thoughts",
      ]);
      // A decided one is left as it was.
      const first = waiting.find((p) => p.proposed === "Email, after 6 PM")!;
      await decideProposal(db, pm, first.id, { decision: "reject" });
      await contact("Phone");
      expect((await pending(db, pm)).map((p) => p.proposed)).toContain("Phone");
    }));

  it("takes revision feedback for a person, posting a grounded comment on the deliverable", () =>
    rolledBack(async (db) => {
      const { pm, project, sessionId, call } = await setUp(db, "status_update");
      const map = await addClientWork(db, pm, project.id, {
        type: "illustrations",
        name: "Harbor map",
      });
      await expect(
        call("capture_revision_feedback", { work: "The sequel", feedback: "Bigger" }),
      ).rejects.toMatchObject({ status: 400 });
      await call("capture_revision_feedback", { work: "harbor map", feedback: "Larger lettering" });
      // As the status names it, too.
      await addClientWork(db, pm, project.id, { type: "cover" });
      await expect(
        call("capture_revision_feedback", { work: "Cover design", feedback: "Warmer" }),
      ).resolves.toEqual({ waitingForApproval: true });
      expect(await tasksOf(db, project.id)).toHaveLength(0);
      const proposal = (await pending(db, pm)).find((p) => p.proposed === "Larger lettering")!;
      expect(proposal.targetTaskId).toBe(map.id);
      expect(proposal.sources).toMatchObject([{ kind: "call", sessionId }]);

      await decideProposal(db, pm, proposal.id, { decision: "approve" });
      expect(await tasksOf(db, project.id)).toHaveLength(0);
      const comments = await listComments(db, pm, map.id);
      expect(comments).toMatchObject([
        {
          authorType: "ai",
          parentId: null,
          sources: [{ kind: "call", sessionId }],
        },
      ]);

      // A second approved feedback on the same deliverable replies into the same thread.
      await call("capture_revision_feedback", { work: "harbor map", feedback: "Darker ink" });
      const second = (await pending(db, pm)).find((p) => p.proposed === "Darker ink")!;
      await decideProposal(db, pm, second.id, { decision: "approve" });
      const threaded = await listComments(db, pm, map.id);
      expect(threaded).toHaveLength(2);
      expect(threaded.some((c) => c.parentId === comments[0].id)).toBe(true);

      const after = await getClientWork(db, map.id);
      expect(after.status).toBe(map.status);
    }));
});

describe("after a welcome call", () => {
  const judged = (missed: string[] = []) =>
    transcriptCriteria().map(({ id }) => ({
      id,
      result: missed.includes(id) ? ("failure" as const) : ("success" as const),
      rationale: "From the transcript",
    }));

  async function welcomed(db: Db) {
    const made = await setUp(db);
    const am = await addStaff(db, "am");
    await updateProject(db, made.pm, made.project.id, { amId: am.id });
    await made.call("log_open_question", { question: "How many cover rounds?" });
    await made.call("propose_checkpoint", { rating: "green", reason: "Pleased" });
    await made.call("end_call");
    const detail = () => getSessionDetail(db, made.pm, made.sessionId);
    return { ...made, am, detail };
  }

  it("leaves a summary draft, a digest and a card for both managers", () =>
    rolledBack(async (db) => {
      const { project, pm, am, detail } = await welcomed(db);
      const { report } = await detail();
      expect(report?.summaryDraft).toContain("Your welcome call for Test Book");
      // The team's wording of a question is never quoted to the client.
      expect(report?.summaryDraft).not.toContain("How many cover rounds?");
      expect(report?.summaryDraft).toContain("The questions you asked on the call");
      expect(report?.digest).toContain("OPEN QUESTIONS AND CALLBACKS");
      expect(report?.checks.find((c) => c.key === "checkpoint")?.result).toBe("pass");
      expect(report?.checks.find((c) => c.key === "both_roles")?.result).toBe("unchecked");
      const review = (await tasksOf(db, project.id)).find((t) => t.title.startsWith("Review the welcome call"))!;
      expect(review.assigneeId).toBe(pm.id);
      expect(await db.select().from(taskMembers).where(eq(taskMembers.taskId, review.id))).toMatchObject([
        { staffId: am.id },
      ]);
    }));

  it("words a question to the client as it was worded for them", () =>
    rolledBack(async (db) => {
      const { pm, call, sessionId } = await setUp(db);
      await call("log_open_question", {
        question: "Will the author's sketches print clearly? She wants to know.",
        forClient: "Whether your pencil sketches will print clearly",
      });
      await call("log_open_question", {
        question: "Audiobook timing?",
        forClient: "When the client can have an audiobook",
      });
      await call("end_call");
      const { report } = await getSessionDetail(db, pm, sessionId);
      expect(report?.summaryDraft).toContain(
        "- Whether your pencil sketches will print clearly\n- Your other questions from the call",
      );
      expect(report?.summaryDraft).not.toMatch(/She wants|the client|Audiobook/);
      expect(report?.digest).toContain("She wants to know");
    }));

  it("is checked against the transcript once, and a miss goes to a person", () =>
    rolledBack(async (db) => {
      const { project, sessionId, detail } = await welcomed(db);
      await db
        .update(agentSessions)
        .set({ platformConversationId: "conv_welcome" })
        .where(eq(agentSessions.id, sessionId));
      expect(await awaitingAnalysis(db)).toEqual([{ id: sessionId, conversationId: "conv_welcome" }]);
      const analysis = {
        transcript: [{ speaker: "agent" as const, text: "Hi, is this Maya?" }],
        judgements: judged([EXPECTATION_POINTS[9].key]),
      };
      const report = await recordAnalysis(db, sessionId, analysis);
      expect(report?.checks.filter((c) => c.result !== "pass")).toMatchObject([
        { key: "expectation_points", result: "fail", detail: expect.stringContaining("Later marketing") },
      ]);
      expect(await awaitingAnalysis(db)).toEqual([]);
      expect(await recordAnalysis(db, sessionId, analysis)).toBeNull();
      expect((await detail()).report?.analysedAt).not.toBeNull();
      expect(
        (await tasksOf(db, project.id)).filter((t) => t.title.startsWith("Check the welcome call")),
      ).toHaveLength(1);
    }));
});

describe("the transcript of any other call", () => {
  it("is brought in once, and does not come back after staff delete it", () =>
    rolledBack(async (db) => {
      const { pm, call, sessionId } = await setUp(db, "status_update");
      await call("end_call");
      await db
        .update(agentSessions)
        .set({ platformConversationId: "conv_status" })
        .where(eq(agentSessions.id, sessionId));
      expect(await awaitingAnalysis(db)).toEqual([{ id: sessionId, conversationId: "conv_status" }]);

      const analysis = {
        transcript: [{ speaker: "agent" as const, text: "Hi, is this Maya?" }],
        judgements: [],
      };
      await recordAnalysis(db, sessionId, analysis);
      expect((await getSessionDetail(db, pm, sessionId)).transcript).toHaveLength(1);
      expect(await awaitingAnalysis(db)).toEqual([]);

      await changeSession(db, pm, sessionId, { action: "delete_transcript" });
      expect(await awaitingAnalysis(db)).toEqual([]);
      await recordAnalysis(db, sessionId, analysis);
      expect((await getSessionDetail(db, pm, sessionId)).transcript).toBeNull();
    }));
});

describe("suggestions", () => {
  it("change nothing until a person approves", () =>
    rolledBack(async (db) => {
      const { pm, client, project, call } = await setUp(db);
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
      expect(await pending(db, pm)).toEqual([]);
      const timeline = await listTimeline(db, project.id);
      expect(
        timeline.filter((e) => e.summary.startsWith("Approved a voice agent suggestion")),
      ).toHaveLength(5);
    }));

  it("count a health rating as the welcome checkpoint only after a welcome call", () =>
    rolledBack(async (db) => {
      for (const [flow, checkpoint] of [["welcome_call", "welcome_call"], ["all_in_one", null]] as const) {
        const { pm, project, call } = await setUp(db, flow, flow);
        if (flow === "all_in_one") await call("confirm_identity");
        await call("propose_checkpoint", { rating: "green", reason: "Pleased" });
        const [proposal] = await pending(db, pm);
        expect(proposal.title).toBe("Health after the call: Green");
        await decideProposal(db, pm, proposal.id, { decision: "approve" });
        expect((await getProjectHealth(db, project.id)).recorded).toMatchObject({ rating: "green", checkpoint });
      }
    }));

  it("can be rejected, and are decided only once", () =>
    rolledBack(async (db) => {
      const { pm, project, call } = await setUp(db);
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
      const { admin, project, pm, call } = await setUp(db);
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
      const { project, pm, call } = await setUp(db);
      await call("propose_correction", { target: "project", field: "genre", value: "Poetry" });
      const primary = await addStaff(db, "am");
      const second = await addStaff(db, "am");
      await updateProject(db, pm, project.id, { amId: primary.id, additionalAmIds: [second.id] });
      const [seen] = await pending(db, second);
      expect(seen.canDecide).toBe(true);
      await decideProposal(db, second, seen.id, { decision: "approve" });
      expect((await getProject(db, project.id)).genre).toBe("Poetry");
    }));

  it("must be something the screens would accept", () =>
    rolledBack(async (db) => {
      const { pm, project, call } = await setUp(db);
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
      const { pm, call } = await setUp(db);
      await call("propose_client_update", { summary: "It is guaranteed to be a bestseller" });
      expect((await pending(db, pm))[0].caution).toContain("guarantee");
    }));
});

describe("the record of a call", () => {
  it("holds every attempt, allowed or refused, and why", () =>
    rolledBack(async (db) => {
      const { sessionId, call } = await setUp(db, "status_update");
      await call("propose_checkpoint", { rating: "green", reason: "Warm" }).catch(() => {});
      await call("get_status");
      await call("make_a_discount").catch(() => {});
      expect((await events(db, sessionId)).map((e) => [e.tool, e.outcome, e.detail])).toEqual([
        ["start_session", "allowed", expect.stringContaining("Started by")],
        ["propose_checkpoint", "refused", "This kind of call does not have that tool"],
        ["get_status", "allowed", null],
        ["unknown", "refused", "There is no such tool"],
      ]);
    }));

  it("cannot be rewritten", () =>
    rolledBack(async (db) => {
      const { call } = await setUp(db);
      await call("transfer_to_human", { reason: "no_ai" });
      for (const change of [
        () => db.update(agentEvents).set({ outcome: "allowed" }),
        () => db.delete(agentEvents),
        () => db.execute(sql`truncate table agent_events`),
      ]) {
        // Each in its own savepoint, so a refusal leaves the test usable.
        await expect(db.transaction(async () => change())).rejects.toThrow();
      }
    }));

  it("keeps a transcript without secrets, and only for a while", () =>
    rolledBack(async (db) => {
      const { pm, sessionId } = await setUp(db);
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
      const { pm, project, call } = await setUp(db);
      await call("log_call_note", { summary: "A short chat" });
      await raiseConcern(db, pm, project.id, { summary: "Slow", severity: "minor" });
      const who = (await listTimeline(db, project.id)).map((e) => e.recordedBy);
      expect(who).toContain("Voice agent, welcome call");
      expect(who).toContain(pm.name);
    }));
});

describe("the door for voice platforms", () => {
  const ask = (token: string | null, given: string | null, body?: string) =>
    new Request("http://crm.test/api/agent/tools/get_status", {
      method: "POST",
      headers: {
        ...(given ? { "x-agent-secret": given } : {}),
        ...(token ? { "x-agent-session": token } : {}),
      },
      body: body ?? "{}",
    });

  it("opens only with the platform secret and a session token", () =>
    rolledBack(async (db) => {
      const { token } = await setUp(db);
      const send = (request: Request, using = env) =>
        handleAgentRequest(() => db, request, "get_status", { env: using });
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
      expect(await good.json()).toHaveProperty("result.book");
    }));
});
