// The days and hours a client asked to be rung, and the handover that comes with an upsell.
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { agentSessions, briefs, clients, deals, handoffs, notifications, projects, scheduledCalls, tasks } from "../src/db/schema";
import { AGENT_FLOWS } from "../src/lib/agent";
import { buildAgentContext } from "../src/server/agent/context";
import { cancelOvertakenCalls } from "../src/server/agent/overtaken";
import { endSession } from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { setMaster } from "../src/server/ai/autopilot";
import { gateCall } from "../src/server/ai/policy";
import { createBrand } from "../src/server/brands";
import { callPreference } from "../src/server/call-preference";
import { createUpsellDeal } from "../src/server/deals";
import { acceptUpsellAddendum, listUpsellAddenda } from "../src/server/upsell-addendum";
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

describe("the handover that comes with an upsell", () => {
  async function upsellSetUp(db: Parameters<Parameters<typeof rolledBack>[0]>[0]) {
    const made = await addManagedProject(db, "Salt Road");
    const admin = await addStaff(db, "admin");
    const seller = await addStaff(db, "upseller");
    const brand = await createBrand(db, admin, { slug: `brand-${randomUUID().slice(0, 8)}`, name: "House" });
    await db.update(projects).set({ brandId: brand.id }).where(eq(projects.id, made.project.id));
    return { ...made, admin, seller, brand };
  }
  const ADDENDUM = {
    deliverables: ["A 30-second book trailer"],
    forms: { cover_design: "sent", illustration: "not_sent" },
    targetDate: "2031-06-01",
    dateFlexibility: "fixed",
    extrasGiven: "A free social card",
    notes: "Wants the trailer for the launch.",
    needsSignoff: true,
    signoffNote: "Check the trailer length",
  };
  const items = [{ planCode: "marketing_starter", unitPriceCents: 149_900, quantity: 1 }];

  it("records it, tells the PM, and turns the promises into cards when it is accepted", () =>
    rolledBack(async (db) => {
      const { admin, seller, pm, project } = await upsellSetUp(db);
      const deal = await createUpsellDeal(db, admin, project.id, { title: "Trailer upsell", items, addendum: ADDENDUM });
      const [row] = await db.select().from(deals).where(eq(deals.id, deal.id));
      expect(row.upsellAddendum).toMatchObject({ status: "submitted", deliverables: ["A 30-second book trailer"], needsSignoff: true, submittedById: admin.id });

      // The form the upseller sent is tracked, and one they did not send is not.
      const status = async (type: string) =>
        (await db.select().from(briefs).where(and(eq(briefs.projectId, project.id), eq(briefs.type, type as never))))[0]?.status;
      expect(await status("cover_design")).toBe("sent");
      expect(await status("illustration")).toBe("not_needed");

      const review = await db.select().from(tasks).where(and(eq(tasks.projectId, project.id), eq(tasks.title, "Review upsell handoff: Trailer upsell")));
      expect(review).toHaveLength(1);
      expect(review[0].assigneeId).toBe(pm.id);
      const told = await db.select().from(notifications).where(and(eq(notifications.recipientId, pm.id), eq(notifications.kind, "pm_handoff")));
      expect(told.map((n) => n.title)).toContain("Upsell handoff: Salt Road");

      // Only the team may accept it.
      await expect(acceptUpsellAddendum(db, seller, project.id, deal.id)).rejects.toMatchObject({ status: 403 });
      await acceptUpsellAddendum(db, pm, project.id, deal.id);

      const titles = (await db.select({ title: tasks.title, stage: tasks.stage }).from(tasks).where(eq(tasks.projectId, project.id)));
      expect(titles.map((t) => t.title)).toEqual(
        expect.arrayContaining(["Promised at sale: A 30-second book trailer", "PM sign-off before the client hears it: Trailer upsell"]),
      );
      expect(titles.find((t) => t.title === "Review upsell handoff: Trailer upsell")?.stage).toBe("completed");
      const [book] = await db.select({ date: projects.clientTargetDate }).from(projects).where(eq(projects.id, project.id));
      expect(book.date).toBe("2031-06-01");

      // What was promised can now be cleared for June to repeat, but is not cleared yet.
      const [hand] = await db.select().from(handoffs).where(eq(handoffs.projectId, project.id));
      expect(hand.promises).toContain("A 30-second book trailer");
      expect(hand.spokenPromises ?? []).not.toContain("A 30-second book trailer");

      const listed = await listUpsellAddenda(db, project.id);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({ status: "accepted", dealNumber: deal.dealNumber, acceptedBy: pm.name });
      // Accepting twice does nothing more.
      await acceptUpsellAddendum(db, pm, project.id, deal.id);
      expect((await db.select().from(tasks).where(eq(tasks.projectId, project.id))).filter((t) => t.title.startsWith("Promised at sale")).length).toBe(1);
    }));

  it("never moves a date the PM already works to", () =>
    rolledBack(async (db) => {
      const { admin, pm, project } = await upsellSetUp(db);
      await db.update(projects).set({ clientTargetDate: "2030-01-15" }).where(eq(projects.id, project.id));
      const deal = await createUpsellDeal(db, admin, project.id, { title: "Another upsell", items, addendum: ADDENDUM });
      await acceptUpsellAddendum(db, pm, project.id, deal.id);
      const [book] = await db.select({ date: projects.clientTargetDate }).from(projects).where(eq(projects.id, project.id));
      expect(book.date).toBe("2030-01-15");
    }));

  it("refuses a handover that holds a password, and makes no deal", () =>
    rolledBack(async (db) => {
      const { admin, project } = await upsellSetUp(db);
      await expect(
        createUpsellDeal(db, admin, project.id, { title: "Leaky upsell", items, addendum: { ...ADDENDUM, notes: "Her password: hunter2hunter2" } }),
      ).rejects.toMatchObject({ status: 400 });
      expect(await db.select().from(deals).where(eq(deals.title, "Leaky upsell"))).toHaveLength(0);
    }));

  it("still takes an upsell with no handover, as before", () =>
    rolledBack(async (db) => {
      const { admin, project } = await upsellSetUp(db);
      const deal = await createUpsellDeal(db, admin, project.id, { title: "Plain upsell", items });
      expect(deal.kind).toBe("upsell");
      expect(await listUpsellAddenda(db, project.id)).toHaveLength(0);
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
