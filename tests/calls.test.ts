// Queueing and placing June's calls. No call is ever really placed: the voice platform is a fake.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { agentSessions, aiActions, briefs, clients, projects, scheduledCalls, tasks } from "../src/db/schema";
import { AGENT_FLOWS } from "../src/lib/agent";
import { BRIEF_FIELDS } from "../src/lib/brief-fields";
import { nextCallWindow } from "../src/lib/ai-calls";
import { collectCalls, type Dialer, placeDueCalls } from "../src/server/agent/dial";
import { callOvertaken } from "../src/server/agent/overtaken";
import { briefCallNeeded, missingQuestions } from "../src/server/agent/questions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { undoAiAction } from "../src/server/ai/actions";
import { changeScheduledCall, setHandsOff, setMaster, setMode } from "../src/server/ai/autopilot";
import type { AnyHarnessTool } from "../src/server/ai/harness/types";
import { projectWriteTools } from "../src/server/ai/harness/write-tools";

import { setDoNotCall } from "../src/server/do-not-call";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// A Monday, 15:00 UTC: inside call hours when the business zone is UTC.
const NOW = new Date("2026-11-02T15:00:00Z");
const NUMBER = "+12076002250";
const ENV = {
  AI_ENABLED: "true",
  AI_AUTONOMY: "true",
  AGENTS_ENABLED: "true",
  AGENT_PLATFORM_SECRET: "s".repeat(40),
  CALL_ALLOWLIST: NUMBER,
};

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
  const admin = await addStaff(db, "admin");
  for (const name of AGENT_FLOWS) await setFlowSwitch(db, admin, name, { enabled: true });
  await setMaster(db, admin, { enabled: true });
  await db.update(clients).set({ phone: NUMBER }).where(eq(clients.id, made.client.id));
  // Old enough that a status call is due.
  await db.update(projects).set({ createdAt: new Date("2026-09-01T00:00:00Z") }).where(eq(projects.id, made.project.id));
  return { ...made, admin };
}

type Env = Record<string, string | undefined>;
const queueTool = (projectId: string) =>
  projectWriteTools({ projectId, pmId: null, amId: null }).find((t) => t.name === "queue_call") as AnyHarnessTool;

/** The project agent asking for a call. */
const plan = (db: Db, projectId: string, flow = "status_update", now = NOW) => {
  const tool = queueTool(projectId);
  return tool.execute(
    { db, runId: "00000000-0000-4000-8000-000000000000", agent: "client_agent", projectId, stepIndex: 0, now, env: ENV },
    tool.schema.parse({ flow, rationale: "The client has not heard from us in a while.", evidence: ["last call"] }),
  );
};

const queue = async (db: Db, projectId: string, extra: Partial<typeof scheduledCalls.$inferInsert> = {}) =>
  (
    await db
      .insert(scheduledCalls)
      .values({
        projectId,
        flow: "status_update",
        state: "queued",
        earliestAt: new Date(NOW.getTime() - 60_000),
        latestAt: new Date(NOW.getTime() + 3_600_000),
        ...extra,
      })
      .returning()
  )[0];
const read = async (db: Db, id: string) => (await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, id)))[0];
const callsOf = (db: Db, projectId: string) => db.select().from(scheduledCalls).where(eq(scheduledCalls.projectId, projectId));
const cardTitles = async (db: Db, projectId: string) =>
  (await db.select().from(tasks).where(eq(tasks.projectId, projectId))).map((c) => c.title);

let counter = 0;
const fakeDialer = (over: Partial<Dialer> = {}) => {
  const placed: { to: string; flow: string }[] = [];
  const dialer: Dialer = {
    problem: async () => null,
    place: async ({ to, flow }) => {
      placed.push({ to, flow });
      return { conversationId: `conv-${++counter}` };
    },
    hungUp: async () => true,
    analysis: async () => null,
    ...over,
  };
  return { dialer, placed };
};

const place = (db: Db, dialer: Dialer, env: Env = ENV, now = NOW) => placeDueCalls(db, dialer, { now, env });

describe("the call window", () => {
  it("is the next stretch of call hours, with at least half an hour of it left, in the client's zone", () => {
    const hours = { start: 9 * 60, end: 18 * 60 };
    const today = nextCallWindow(NOW, "UTC", hours)!;
    expect(today.earliestAt.toISOString()).toBe("2026-11-02T15:00:00.000Z");
    expect(today.latestAt.toISOString()).toBe("2026-11-02T18:00:00.000Z");
    // Friday evening: the next weekday morning.
    const weekend = nextCallWindow(new Date("2026-11-06T20:00:00Z"), "UTC", hours)!;
    expect(weekend.earliestAt.toISOString()).toBe("2026-11-09T09:00:00.000Z");
    // New York is five hours behind in November: 09:00 there is 14:00 UTC.
    const york = nextCallWindow(new Date("2026-11-02T03:00:00Z"), "America/New_York", hours)!;
    expect(york.earliestAt.toISOString()).toBe("2026-11-02T14:00:00.000Z");
  });
});

describe("queueing a call", () => {
  it("queues the kind that is due, with a window made by code, and can be undone", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);

      expect(await plan(db, project.id)).toMatchObject({ ok: true, verdict: "execute" });
      const [call] = await callsOf(db, project.id);
      expect(call).toMatchObject({ flow: "status_update", state: "queued", attempt: 1 });
      expect(call.earliestAt.toISOString()).toBe("2026-11-02T15:00:00.000Z");

      const [action] = await db.select().from(aiActions).where(eq(aiActions.projectId, project.id));
      expect(action).toMatchObject({ kind: "call_queue", decision: "executed" });
      await undoAiAction(db, pm, action.id);
      expect((await read(db, call.id)).state).toBe("cancelled");
    }));

  it("has no way to ask for a welcome call", () => {
    expect(queueTool("x").schema.safeParse({ flow: "welcome_call", rationale: "r", evidence: [] }).success).toBe(false);
  });

  it("queues nothing for hands off, a switch that is off, or a call that is not due", () =>
    rolledBack(async (db) => {
      const { project, admin } = await setUp(db);

      await setHandsOff(db, admin, project.id, { handsOff: true });
      expect(await plan(db, project.id)).toMatchObject({ ok: false, verdict: "drop" });
      await setHandsOff(db, admin, project.id, { handsOff: false });

      await setMode(db, admin, "call_queue", { mode: "off" });
      expect(await plan(db, project.id)).toMatchObject({ ok: false, verdict: "drop" });
      await setMode(db, admin, "call_queue", { mode: "auto" });

      await setFlowSwitch(db, admin, "status_update", { enabled: false });
      expect(await plan(db, project.id)).toMatchObject({ error: "That kind of call is not currently due" });
      expect(await callsOf(db, project.id)).toHaveLength(0);
    }));

  it("only suggests, as a held call, when the kind is set to suggest", () =>
    rolledBack(async (db) => {
      const { project, admin } = await setUp(db);
      await setMode(db, admin, "call_queue", { mode: "suggest" });
      expect(await plan(db, project.id)).toMatchObject({ verdict: "queue" });
      expect((await callsOf(db, project.id))[0].state).toBe("held");
    }));

  it("says plainly whether the call goes ahead by itself", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      expect(await plan(db, project.id)).toMatchObject({
        output: { state: "queued", note: expect.stringContaining("not waiting for anyone's approval") },
      });
    }));

  it("does not queue again a call someone cancelled, until the usual time has passed", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      await plan(db, project.id);
      const [call] = await callsOf(db, project.id);
      await changeScheduledCall(db, pm, call.id, { action: "cancel" }, NOW);
      const day = 86_400_000;
      expect(await plan(db, project.id, "status_update", new Date(NOW.getTime() + 2 * day))).toMatchObject({ ok: false });
      expect(await plan(db, project.id, "status_update", new Date(NOW.getTime() + 15 * day))).toMatchObject({ ok: true });
    }));

  it("still queues again a call the system dropped", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      await queue(db, project.id, { state: "cancelled", reason: "The time window passed" });
      expect(await plan(db, project.id)).toMatchObject({ ok: true });
    }));

  it("needs a brief call only for a form still out or a required answer missing", () =>
    rolledBack(async (db) => {
      const { project, client, admin } = await setUp(db);
      await db.delete(briefs).where(eq(briefs.projectId, project.id));
      const [brief] = await db
        .insert(briefs)
        .values({ projectId: project.id, type: "cover_design", status: "sent" })
        .returning();
      expect(await briefCallNeeded(db, project.id)).toBe(true);

      await db.update(briefs).set({ status: "submitted" }).where(eq(briefs.id, brief.id));
      expect(await briefCallNeeded(db, project.id)).toBe(true);

      // Every required question answered, the optional ones left blank.
      const answers = Object.fromEntries(
        BRIEF_FIELDS.cover_design
          .filter((f) => f.required)
          .map((f) => [
            f.key,
            f.kind === "yesno" ? true : f.kind === "number" ? 1 : f.kind === "choice" ? f.options![0].value
              : f.kind === "choices" ? [f.options![0].value] : f.kind === "lines" ? ["x"] : "x",
          ]),
      );
      await db.update(briefs).set({ answers }).where(eq(briefs.id, brief.id));
      expect((await missingQuestions(db, project.id)).remaining).toBeGreaterThan(0);
      expect(await briefCallNeeded(db, project.id)).toBe(false);

      // One already queued by the AI is dropped before it rings; one a person approved is not.
      const call = await queue(db, project.id, { flow: "brief_gathering" });
      expect(await callOvertaken(db, call, client.id)).toMatch("Every form is in");
      expect(await callOvertaken(db, { ...call, approvedById: admin.id }, client.id)).toBeNull();
    }));
});

describe("placing a call", () => {
  it("rings the number on record, from the system, and does not ring twice", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const call = await queue(db, project.id);
      const { dialer, placed } = fakeDialer();

      expect(await place(db, dialer)).toEqual(["placed a call"]);
      expect(placed).toEqual([{ to: NUMBER, flow: "status_update" }]);
      const after = await read(db, call.id);
      expect(after.state).toBe("placed");
      const [session] = await db.select().from(agentSessions).where(eq(agentSessions.id, after.sessionId!));
      expect(session).toMatchObject({ mode: "phone", startedById: null, platformConversationId: expect.stringMatching(/^conv-/) });
      const [action] = await db.select().from(aiActions).where(eq(aiActions.projectId, project.id));
      expect(action).toMatchObject({ kind: "call_queue", decision: "executed" });

      expect(await place(db, dialer)).toEqual([]);
      expect(placed).toHaveLength(1);
    }));

  it("holds a number that is not on the allowlist, and rings it only after an admin releases it", () =>
    rolledBack(async (db) => {
      const { project, admin, pm } = await setUp(db);
      const call = await queue(db, project.id);
      const { dialer, placed } = fakeDialer();

      for (const CALL_ALLOWLIST of ["+12025550100", ""]) {
        await db.update(scheduledCalls).set({ state: "queued", approvedById: null }).where(eq(scheduledCalls.id, call.id));
        expect(await place(db, dialer, { ...ENV, CALL_ALLOWLIST })).toEqual(["held a call"]);
        expect((await read(db, call.id)).state).toBe("held");
      }
      expect(placed).toHaveLength(0);

      // Someone outside the book's account team cannot release it.
      const outsider = await addStaff(db, "am");
      await expect(changeScheduledCall(db, outsider, call.id, { action: "release" }, NOW)).rejects.toMatchObject({ status: 403 });
      void pm;
      // A number on someone else's list still cannot be rung, even after a release.
      await changeScheduledCall(db, admin, call.id, { action: "release" }, NOW);
      expect(await place(db, dialer, { ...ENV, CALL_ALLOWLIST: "+12025550100" })).toEqual(["cancelled a call"]);
      expect(placed).toHaveLength(0);

      // With no list at all, the admin's release is the permission.
      await db.update(scheduledCalls).set({ state: "held", approvedById: null }).where(eq(scheduledCalls.id, call.id));
      await changeScheduledCall(db, admin, call.id, { action: "release" }, NOW);
      expect(await place(db, dialer, { ...ENV, CALL_ALLOWLIST: "" })).toEqual(["placed a call"]);
      expect(placed).toEqual([{ to: NUMBER, flow: "status_update" }]);
      expect((await read(db, call.id)).approvedById).toBe(admin.id);
    }));

  it("waits outside call hours, and cancels a call whose window has passed", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const call = await queue(db, project.id, {
        earliestAt: new Date("2026-11-02T03:00:00Z"),
        latestAt: new Date("2026-11-02T20:00:00Z"),
      });
      const { dialer, placed } = fakeDialer();
      expect(await place(db, dialer, ENV, new Date("2026-11-02T03:30:00Z"))).toEqual([]);
      expect((await read(db, call.id)).state).toBe("queued");
      expect(await place(db, dialer, ENV, new Date("2026-11-02T20:30:00Z"))).toEqual(["cancelled a call"]);
      expect((await read(db, call.id)).state).toBe("cancelled");
      expect(placed).toHaveLength(0);
    }));

  it("is stopped by Do not call, with a card for the team, and waits when the voice platform is not set up", () =>
    rolledBack(async (db) => {
      const { project, pm, client } = await setUp(db);
      const call = await queue(db, project.id);
      const down = fakeDialer({ problem: async () => "no public address is open" });
      expect(await place(db, down.dialer)).toEqual(["calls are not set up: no public address is open"]);
      expect((await read(db, call.id)).state).toBe("queued");

      await setDoNotCall(db, pm, client.id, { on: true });
      const { dialer, placed } = fakeDialer();
      expect(await place(db, dialer)).toEqual(["cancelled a call"]);
      expect(placed).toHaveLength(0);
      expect((await cardTitles(db, project.id)).some((t) => t.startsWith("A call could not go"))).toBe(true);
    }));

  it("records a failure to place, ends the session and tells the team", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const call = await queue(db, project.id);
      const { dialer } = fakeDialer({
        place: async () => {
          throw new Error("ElevenLabs did not place the call: busy");
        },
      });
      expect(await place(db, dialer)).toEqual(["a call failed"]);
      expect(await read(db, call.id)).toMatchObject({ state: "failed" });
      const sessions = await db.select().from(agentSessions).where(eq(agentSessions.projectId, project.id));
      expect(sessions.length).toBeGreaterThan(0);
      expect(sessions.every((s) => s.endedAt)).toBe(true);
      expect((await cardTitles(db, project.id)).some((t) => t.startsWith("A call could not be placed"))).toBe(true);
    }));
});

describe("following a placed call", () => {
  const placeOne = async (db: Db, projectId: string, extra: Partial<typeof scheduledCalls.$inferInsert> = {}) => {
    const call = await queue(db, projectId, extra);
    expect(await place(db, fakeDialer().dialer)).toEqual(["placed a call"]);
    return call;
  };
  const talk = (...lines: ["agent" | "caller", string][]) => ({
    transcript: lines.map(([speaker, text]) => ({ speaker, text })),
    judgements: [],
  });
  const answered = talk(["agent", "Hello"], ["caller", "Hi"]);
  const voicemail = talk(["agent", "Hello, this is June"]);
  const later = new Date(NOW.getTime() + 600_000);

  it("finishes a call that reached the client", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const call = await placeOne(db, project.id);
      const { dialer } = fakeDialer({ analysis: async () => answered });
      expect(await collectCalls(db, dialer, { now: later, env: ENV })).toEqual(["finished a call"]);
      expect((await read(db, call.id)).state).toBe("done");
    }));

  it("leaves a call that is still going", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const call = await placeOne(db, project.id);
      const { dialer } = fakeDialer({ hungUp: async () => false });
      expect(await collectCalls(db, dialer, { now: new Date(NOW.getTime() + 60_000), env: ENV })).toEqual([]);
      expect((await read(db, call.id)).state).toBe("placed");
    }));

  it("queues one more try for the next business day after a voicemail, then tells the team", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const first = await placeOne(db, project.id);
      const { dialer } = fakeDialer({ analysis: async () => voicemail });
      expect(await collectCalls(db, dialer, { now: later, env: ENV })).toEqual(["queued a retry"]);
      expect((await read(db, first.id)).state).toBe("done");
      const retry = (await callsOf(db, project.id)).find((c) => c.attempt === 2)!;
      expect(retry).toMatchObject({ state: "queued", flow: "status_update" });
      expect(retry.earliestAt.toISOString()).toBe("2026-11-03T09:00:00.000Z");

      // The second try is also not answered: no third, a card for the team instead.
      const day = new Date("2026-11-03T16:00:00Z");
      expect(await place(db, fakeDialer().dialer, ENV, day)).toEqual(["placed a call"]);
      const final = new Date(day.getTime() + 600_000);
      expect(await collectCalls(db, dialer, { now: final, env: ENV })).toEqual(["could not reach a client"]);
      expect((await callsOf(db, project.id)).filter((c) => c.state === "queued")).toHaveLength(0);
      expect((await cardTitles(db, project.id)).some((t) => t.startsWith("Could not reach"))).toBe(true);
    }));
});
