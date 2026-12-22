// The days and hours a client asked to be rung, and the calls still waiting after one ends.
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { agentSessions, clients, handoffs, scheduledCalls } from "../src/db/schema";
import { AGENT_FLOWS } from "../src/lib/agent";
import { buildAgentContext } from "../src/server/agent/context";
import { cancelOvertakenCalls } from "../src/server/agent/overtaken";
import { endSession } from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { setMaster } from "../src/server/ai/autopilot";
import { gateCall } from "../src/server/ai/policy";
import { callPreference } from "../src/server/call-preference";
import { addManagedProject, addStaff, readyForWelcome, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// A Wednesday at ten in the morning, in the zone the business keeps.
const NOW = new Date("2026-11-04T10:00:00Z");
const ENV = {
  AI_ENABLED: "true",
  AI_AUTONOMY: "true",
  AGENTS_ENABLED: "true",
  AGENT_PLATFORM_SECRET: "s".repeat(40),
  CALL_ALLOWLIST: "+12076002250",
  CALL_HOURS: "09:00-18:00",
};

let zone: string | undefined;
beforeAll(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterAll(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

async function callSetUp(db: Parameters<Parameters<typeof rolledBack>[0]>[0], contactHours: string | null, approved: boolean) {
  const made = await addManagedProject(db);
  const admin = await addStaff(db, "admin");
  await setMaster(db, admin, { enabled: true });
  for (const name of AGENT_FLOWS) await setFlowSwitch(db, admin, name, { enabled: true });
  await db.update(clients).set({ phone: "+12076002250", timeZone: "UTC" }).where(eq(clients.id, made.client.id));
  await readyForWelcome(db, made.pm, made.project.id);
  await db.update(handoffs).set({ contactHours }).where(eq(handoffs.projectId, made.project.id));
  const [call] = await db
    .insert(scheduledCalls)
    .values({
      projectId: made.project.id,
      flow: "welcome_call",
      earliestAt: new Date(NOW.getTime() - 60_000),
      latestAt: new Date(NOW.getTime() + 3_600_000),
      createdAt: new Date(NOW.getTime() - 3_600_000),
      approvedById: approved ? admin.id : null,
    })
    .returning();
  return { ...made, admin, call };
}

describe("a client's own call hours", () => {
  it("reads the days and hours from the handoff, and falls back to the company's", () =>
    rolledBack(async (db) => {
      const { project } = await callSetUp(db, "after 5", false);
      expect(await callPreference(db, project.id, ENV)).toMatchObject({
        asked: true,
        hours: { start: 17 * 60, end: 21 * 60 },
        companyHours: { start: 9 * 60, end: 18 * 60 },
      });
      await db.update(handoffs).set({ contactHours: null, contactDays: ["tue", "thu"] }).where(eq(handoffs.projectId, project.id));
      expect(await callPreference(db, project.id, ENV)).toMatchObject({ asked: true, days: ["tue", "thu"], hours: { start: 9 * 60, end: 18 * 60 } });
      await db.update(handoffs).set({ contactDays: null }).where(eq(handoffs.projectId, project.id));
      expect(await callPreference(db, project.id, ENV)).toMatchObject({ asked: false, days: null });
    }));

  it("holds a call the AI queued to the client's hours, but a person's approval to the company's", () =>
    rolledBack(async (db) => {
      const queued = await callSetUp(db, "after 5", false);
      // Ten in the morning is inside the company's hours and outside "after 5".
      expect(await gateCall(db, queued.call, { now: NOW, env: ENV })).toMatchObject({
        verdict: "wait",
        reasons: ["Outside the days and hours the client asked to be rung"],
      });
      // The same call a minute after five goes ahead.
      const evening = new Date("2026-11-04T17:05:00Z");
      const later = { ...queued.call, latestAt: new Date("2026-11-04T19:00:00Z"), earliestAt: new Date("2026-11-04T17:00:00Z") };
      expect((await gateCall(db, later, { now: evening, env: ENV })).verdict).toBe("place");
      // With nothing asked, ten in the morning is fine.
      await db.update(handoffs).set({ contactHours: null }).where(eq(handoffs.projectId, queued.project.id));
      expect((await gateCall(db, queued.call, { now: NOW, env: ENV })).verdict).toBe("place");
    }));

  it("leaves a call a person approved to the company's hours", () =>
    rolledBack(async (db) => {
      const { call } = await callSetUp(db, "after 5", true);
      expect((await gateCall(db, call, { now: NOW, env: ENV })).verdict).toBe("place");
    }));

  it("gives June the client's preference and offers call backs at the right time of day", () =>
    rolledBack(async (db) => {
      const { project } = await callSetUp(db, "after 5", false);
      await db.update(handoffs).set({ contactDays: ["tue", "thu"], language: "Spanish" }).where(eq(handoffs.projectId, project.id));
      const { context } = await buildAgentContext(db, project.id, { now: NOW });
      expect(context.contact).toEqual({ bestDays: ["Tuesday", "Thursday"], bestHours: "after 5", language: "Spanish" });
      expect(context.callbackSlots).toEqual(["tomorrow evening", "Tuesday evening"]);
    }));
});

describe("a finished call and the calls still waiting", () => {
  async function waitingSetUp(db: Parameters<Parameters<typeof rolledBack>[0]>[0]) {
    const made = await addManagedProject(db);
    const other = await addManagedProject(db, "Someone Else's Book");
    await db.update(clients).set({ phone: "+12076002250" }).where(eq(clients.id, made.client.id));
    return { ...made, other };
  }
  const waiting = (db: Parameters<Parameters<typeof rolledBack>[0]>[0], projectId: string, flow: "welcome_call" | "brief_gathering" | "status_update", state: "queued" | "held" = "queued") =>
    db
      .insert(scheduledCalls)
      .values({
        projectId,
        flow,
        state,
        earliestAt: new Date(NOW.getTime() + 3_600_000),
        latestAt: new Date(NOW.getTime() + 7_200_000),
        createdAt: new Date(NOW.getTime() - 600_000),
      })
      .returning()
      .then((rows) => rows[0]);
  const call = async (db: Parameters<Parameters<typeof rolledBack>[0]>[0], clientId: string, projectId: string, flow: "welcome_call" | "all_in_one" | "status_update") => {
    const [session] = await db
      .insert(agentSessions)
      .values({
        flow,
        mode: "phone",
        projectId,
        clientId,
        tokenHash: randomUUID(),
        connected: true,
        // Under way before the waiting call was queued: it began ten minutes earlier.
        createdAt: new Date(NOW.getTime() - 1_200_000),
        expiresAt: new Date(NOW.getTime() + 3_600_000),
      })
      .returning();
    return session;
  };
  const stateOf = async (db: Parameters<Parameters<typeof rolledBack>[0]>[0], id: string) =>
    (await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, id)))[0];

  it("cancels the calls that were queued while it was running, queued or held, as soon as it ends", () =>
    rolledBack(async (db) => {
      const { client, project, other } = await waitingSetUp(db);
      const welcome = await waiting(db, project.id, "welcome_call");
      const brief = await waiting(db, project.id, "brief_gathering", "held");
      const elsewhere = await waiting(db, other.project.id, "welcome_call");
      const session = await call(db, client.id, project.id, "all_in_one");

      // Still running: nothing is cancelled yet.
      await cancelOvertakenCalls(db, session.id, NOW);
      expect((await stateOf(db, welcome.id)).state).toBe("queued");

      await endSession(db, session.id, "completed", NOW);
      expect(await stateOf(db, welcome.id)).toMatchObject({ state: "cancelled", reason: "The client was reached by another call after this one was queued" });
      expect((await stateOf(db, brief.id)).state).toBe("cancelled");
      // Another client's call is not touched.
      expect((await stateOf(db, elsewhere.id)).state).toBe("queued");
    }));

  it("leaves a waiting call alone when the call was a voicemail or went nowhere", () =>
    rolledBack(async (db) => {
      const { client, project } = await waitingSetUp(db);
      const welcome = await waiting(db, project.id, "welcome_call");
      const voicemail = await call(db, client.id, project.id, "welcome_call");
      await endSession(db, voicemail.id, "voicemail", NOW);
      expect((await stateOf(db, welcome.id)).state).toBe("queued");
    }));

  it("keeps a different kind of call that the finished one did not cover", () =>
    rolledBack(async (db) => {
      const { client, project } = await waitingSetUp(db);
      const status = await waiting(db, project.id, "status_update");
      const brief = await waiting(db, project.id, "brief_gathering");
      const session = await call(db, client.id, project.id, "welcome_call");
      await endSession(db, session.id, "completed", NOW);
      // Any call tells the client where things stand, so the status call goes; a brief call is its own matter.
      expect((await stateOf(db, status.id)).state).toBe("cancelled");
      // (This book has no brief questions at all, so that call may go for its own reason, but not because of this call.)
      expect((await stateOf(db, brief.id)).reason).not.toBe("The client was reached by another call after this one was queued");
    }));
});
