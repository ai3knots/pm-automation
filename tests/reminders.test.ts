// Reminders for what has waited too long: raised once, at the right time, for the right people.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { agentProposals, reminders, scheduledCalls, taskMembers, tasks } from "../src/db/schema";
import { decideProposal, listProposals } from "../src/server/agent/proposals";
import { saveBrief } from "../src/server/briefs";
import { updateLead } from "../src/server/leads";
import { updateProject } from "../src/server/projects";
import { runReminders } from "../src/server/reminders";
import { updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const ENV = {
  BUSINESS_HOURS: "09:00-18:00",
  GOOGLE_FORM_COVER_LINK: "https://forms.test/cover?e=client@example.invalid",
};
// 2026-11-02 is a Monday. All times are UTC, which is the business zone here.
const at = (day: string, time = "11:00") => new Date(`${day}T${time}:00Z`);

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
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await updateLead(db, made.pm, made.client.id, { email: "client@example.invalid" });
  return { ...made, am };
}

const cardsOf = (db: Db, projectId: string) => db.select().from(tasks).where(eq(tasks.projectId, projectId));

describe("forms the client has not sent back", () => {
  it("are reminded the next business day, escalated at 3 with a call to chase, and never twice", () =>
    rolledBack(async (db) => {
      const { pm, am, project } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });

      expect(await runReminders(db, { now: at("2026-11-02", "15:00"), env: ENV })).toEqual([]);

      const first = await runReminders(db, { now: at("2026-11-03"), env: ENV });
      expect(first).toMatchObject([{ kind: "forms_unreturned", level: 1, draft: true }]);
      const [card] = (await cardsOf(db, project.id)).filter((t) => t.id === first[0].cardId);
      expect(card.assigneeId).toBe(am.id);
      expect(card.title).toContain("Forms not returned");

      // A reminder email is waiting in the inbox, from the CRM, not from a call.
      const [draft] = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(draft).toMatchObject({ source: "system", sessionId: null, status: "pending" });
      expect(draft.payload).toMatchObject({ kind: "email_draft", to: "client@example.invalid" });
      expect(JSON.stringify(draft.payload)).toContain("https://forms.test/cover?e=client%40example.invalid");

      expect(await runReminders(db, { now: at("2026-11-03", "15:00"), env: ENV })).toEqual([]);
      expect(await runReminders(db, { now: at("2026-11-04"), env: ENV })).toEqual([]);

      // Three business days on: the escalation, and a call to chase the forms.
      const second = await runReminders(db, { now: at("2026-11-05"), env: ENV });
      expect(second).toHaveLength(2);
      const escalationRaised = second.find((r) => r.kind === "forms_unreturned")!;
      expect(escalationRaised).toMatchObject({ level: 2, draft: false });
      const [escalation] = (await cardsOf(db, project.id)).filter((t) => t.id === escalationRaised.cardId);
      // The PM owns the escalation, and the AM is on it too.
      expect(escalation.assigneeId).toBe(pm.id);
      expect(escalation.priority).toBe("high");
      const members = await db.select().from(taskMembers).where(eq(taskMembers.taskId, escalation.id));
      expect(members.map((m) => m.staffId)).toEqual([am.id]);
      // The call is held for the account team to approve, and asks the brief questions.
      expect(second.find((r) => r.kind === "forms_call")).toMatchObject({ level: 1, draft: false });
      const calls = await db.select().from(scheduledCalls).where(eq(scheduledCalls.projectId, project.id));
      expect(calls).toMatchObject([{ flow: "brief_gathering", state: "held" }]);
      expect(calls[0].reason).toContain("Forms not back after 3 business days");
      expect(await runReminders(db, { now: at("2026-11-06"), env: ENV })).toEqual([]);
      expect(await db.select().from(reminders).where(eq(reminders.projectId, project.id))).toHaveLength(3);
    }));

  it("close their cards and withdraw the unsent email when the last form comes back", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
      await saveBrief(db, pm, project.id, "editing_proofreading", { status: "sent", sentOn: "2026-11-02" });
      const [raised] = await runReminders(db, { now: at("2026-11-03"), env: ENV });
      const card = async () => (await cardsOf(db, project.id)).find((t) => t.id === raised.cardId)!;
      const email = async () => (await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id)))[0];

      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      expect((await card()).stage).toBe("todo");
      expect((await email()).status).toBe("pending");

      await saveBrief(db, pm, project.id, "editing_proofreading", { status: "needs_information" });
      expect((await card()).stage).toBe("completed");
      expect((await email()).status).toBe("expired");
    }));

  it("are left alone once they come back", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted", sentOn: "2026-11-02" });
      expect(await runReminders(db, { now: at("2026-11-11"), env: ENV })).toEqual([]);
    }));
});

describe("when reminders are raised", () => {
  it("only on a weekday, in business hours, in the business time zone", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
      expect(await runReminders(db, { now: at("2026-11-03", "08:59"), env: ENV })).toEqual([]);
      expect(await runReminders(db, { now: at("2026-11-03", "18:00"), env: ENV })).toEqual([]);
      // Saturday.
      expect(await runReminders(db, { now: at("2026-11-07", "11:00"), env: ENV })).toEqual([]);
      expect(await runReminders(db, { now: at("2026-11-03", "08:59"), env: ENV, anyTime: true })).toHaveLength(1);
    }));

  it("never for a book that is on hold", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
      await updateProject(db, pm, project.id, { state: "on_hold" });
      expect(await runReminders(db, { now: at("2026-11-11"), env: ENV })).toEqual([]);
    }));
});

describe("client work", () => {
  it("waiting on the client is reminded at 5 business days, with what is needed in the email", () =>
    rolledBack(async (db) => {
      const { pm, am, project } = await setUp(db);
      await addClientWork(db, pm, project.id, {
        type: "cover",
        stage: "waiting",
        waitingSince: "2026-11-02",
        clientNextStep: "Send us your author photo",
      });
      expect(await runReminders(db, { now: at("2026-11-06"), env: ENV })).toEqual([]);
      const raised = await runReminders(db, { now: at("2026-11-09"), env: ENV });
      expect(raised).toMatchObject([{ kind: "client_waiting", level: 1, draft: true }]);
      const [card] = (await cardsOf(db, project.id)).filter((t) => t.id === raised[0].cardId);
      expect(card.assigneeId).toBe(am.id);
      const [draft] = await db.select().from(agentProposals).where(eq(agentProposals.projectId, project.id));
      expect(JSON.stringify(draft.payload)).toContain("Send us your author photo");
      expect(JSON.stringify(draft.payload)).toContain("Cover design");
    }));

  it("waiting for the PM's review is reminded the next business day, for the PM, with no email", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const work = await addClientWork(db, pm, project.id, { type: "proofreading" });
      await updateTask(db, pm, work.id, { stage: "review" });
      // Moved into review just now. Four days on, at least one business day has passed.
      const later = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000);
      const raised = await runReminders(db, { now: later, env: ENV, anyTime: true });
      expect(raised.some((r) => r.kind === "review_waiting" && r.level === 1 && !r.draft)).toBe(true);
      const card = (await cardsOf(db, project.id)).find((t) => t.title.startsWith("Waiting for internal review"));
      expect(card?.assigneeId).toBe(pm.id);
    }));

  it("ready for the client but not sent is reminded at 2 business days, for the AM, with no email", () =>
    rolledBack(async (db) => {
      const { pm, am, project } = await setUp(db);
      await addClientWork(db, pm, project.id, { type: "cover", stage: "ready", waitingSince: "2026-11-02" });
      expect(await runReminders(db, { now: at("2026-11-03"), env: ENV })).toEqual([]);
      const raised = await runReminders(db, { now: at("2026-11-04"), env: ENV });
      expect(raised).toMatchObject([{ kind: "ready_unsent", level: 1, draft: false }]);
      const [card] = (await cardsOf(db, project.id)).filter((t) => t.id === raised[0].cardId);
      expect(card.assigneeId).toBe(am.id);
      expect(card.title).toContain("Ready for the client, not sent");
    }));

  it("is not reminded once the work moves on", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const work = await addClientWork(db, pm, project.id, {
        type: "cover",
        stage: "waiting",
        waitingSince: "2026-11-02",
      });
      await db.update(tasks).set({ stage: "in_progress", waitingSince: null }).where(eq(tasks.id, work.id));
      expect(await runReminders(db, { now: at("2026-11-11"), env: ENV })).toEqual([]);
    }));
});

describe("the reminder email", () => {
  it("is not sent until a person approves it, and not at all without a mailbox", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
      await runReminders(db, { now: at("2026-11-05"), env: ENV });
      const pending = await listProposals(db, pm, and(eq(agentProposals.status, "pending")));
      const draft = pending.find((p) => p.kind === "email_draft")!;
      expect(draft).toMatchObject({ sessionId: null, flow: null, canDecide: true });
      expect(draft.caution).toContain("sends this email now");

      const saved = { user: process.env.MAIL_USER, pass: process.env.MAIL_APP_PASSWORD };
      process.env.MAIL_USER = "";
      process.env.MAIL_APP_PASSWORD = "";
      try {
        await expect(decideProposal(db, pm, draft.id, { decision: "approve" })).rejects.toMatchObject({ status: 503 });
      } finally {
        if (saved.user !== undefined) process.env.MAIL_USER = saved.user;
        if (saved.pass !== undefined) process.env.MAIL_APP_PASSWORD = saved.pass;
      }
      const [after] = await db.select().from(agentProposals).where(eq(agentProposals.id, draft.id));
      expect(after.status).toBe("pending");
    }));
});
