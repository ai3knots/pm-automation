// The welcome call comes before the forms do. What the CRM does about that: tells June what each
// form is for, resends links on request, hands the PM a card to date the work when a form comes
// back, and chases the dates if that day passes.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { clients, tasks } from "../src/db/schema";
import { callTool } from "../src/server/agent/dispatch";
import { buildAgentContext } from "../src/server/agent/context";
import type { AgentServices } from "../src/server/agent/services";
import { startSimulatedSession } from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { saveBrief } from "../src/server/briefs";
import { updateProject } from "../src/server/projects";
import { runReminders } from "../src/server/reminders";
import { updateTask } from "../src/server/tasks";
import type { Mailbox, Outgoing } from "../src/server/mail";
import { addManagedProject, addStaff, readyForWelcome, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const ENV = {
  BUSINESS_HOURS: "09:00-18:00",
  GOOGLE_FORM_COVER_LINK: "https://forms.test/cover?e=client@example.invalid",
};
const at = (day: string, time = "11:00") => new Date(`${day}T${time}:00Z`);

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  vi.unstubAllEnvs();
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  return { ...made, am };
}

const cardsOf = (db: Db, projectId: string) => db.select().from(tasks).where(eq(tasks.projectId, projectId));

describe("a form that comes back", () => {
  it("hands the PM a card to date the work, due the next business day, once, while the AI is off", () =>
    rolledBack(async (db) => {
      vi.stubEnv("AI_ENABLED", "false");
      const { pm, am, project } = await setUp(db);
      await addClientWork(db, pm, project.id, { type: "cover" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
      expect((await cardsOf(db, project.id)).filter((t) => t.title.startsWith("Confirm dates"))).toHaveLength(0);

      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      const [card] = (await cardsOf(db, project.id)).filter((t) => t.title.startsWith("Confirm dates for the cover design"));
      expect(card).toBeDefined();
      expect(card.assigneeId).toBe(pm.id);
      expect(card.priority).toBe("high");
      expect(card.description).toContain("within a day");
      expect(card.description).toContain("Cover");
      expect(card.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      // Saving it again, or answering the rest later, does not make a second card.
      await saveBrief(db, pm, project.id, "cover_design", { status: "needs_information" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      expect((await cardsOf(db, project.id)).filter((t) => t.title.startsWith("Confirm dates for the cover design"))).toHaveLength(1);
      expect(am.id).toBeDefined();
    }));

  it("makes no card when the AI drafts the roadmap instead", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await addClientWork(db, pm, project.id, { type: "cover" });
      vi.stubEnv("AI_ENABLED", "true");
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      expect((await cardsOf(db, project.id)).filter((t) => t.title.startsWith("Confirm dates"))).toHaveLength(0);
    }));

  it("makes no card when the work it starts is already dated", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await addClientWork(db, pm, project.id, { type: "cover", dueDate: "2027-01-15" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      expect((await cardsOf(db, project.id)).filter((t) => t.title.startsWith("Confirm dates"))).toHaveLength(0);
    }));

  it("reminds the account manager when the dates are still not set the next business day", () =>
    rolledBack(async (db) => {
      const { pm, am, project } = await setUp(db);
      const work = await addClientWork(db, pm, project.id, { type: "cover" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted", submittedOn: "2026-11-02" });

      expect(await runReminders(db, { now: at("2026-11-02", "15:00"), env: ENV })).toEqual([]);
      const raised = await runReminders(db, { now: at("2026-11-03"), env: ENV });
      expect(raised).toMatchObject([{ kind: "dates_unconfirmed", level: 1, draft: false }]);
      const [card] = (await cardsOf(db, project.id)).filter((t) => t.id === raised[0].cardId);
      expect(card.assigneeId).toBe(am.id);
      expect(card.title).toContain("Dates still to confirm");

      // Once the work is dated, it is left alone.
      await updateTask(db, pm, work.id, { dueDate: "2026-11-20" });
      expect(await runReminders(db, { now: at("2026-11-05"), env: ENV })).toEqual([]);
    }));
});

describe("what June knows about the forms", () => {
  it("lists only the forms that are expected, with what each is for and what it starts", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
      await saveBrief(db, pm, project.id, "editing_proofreading", { status: "needs_information" });
      await saveBrief(db, pm, project.id, "illustration", { status: "not_needed" });

      const { context } = await buildAgentContext(db, project.id);
      expect(context.forms.map((f) => f.form).sort()).toEqual(["Book Cover Questionnaire", "Editing & Proofreading Form"]);
      const cover = context.forms.find((f) => f.form === "Book Cover Questionnaire")!;
      expect(cover).toMatchObject({ status: "not received yet", unlocks: "the cover design work" });
      expect(cover.purpose).toContain("style");
      expect(cover.questions).toBeGreaterThan(0);
      expect(cover.answered).toBe(0);
      expect(cover.stillNeeded).toBeGreaterThan(0);
      expect(context.forms.find((f) => f.form === "Editing & Proofreading Form")?.status).toBe("received, with some answers still needed");
    }));
});

describe("the welcome call's form links", () => {
  it("resends only the forms still owed, once, and hands it to the team when it cannot", () =>
    rolledBack(async (db) => {
      const { pm, project, client } = await setUp(db);
      const admin = await addStaff(db, "admin");
      await readyForWelcome(db, pm, project.id);
      await db.update(clients).set({ email: "client@example.invalid" }).where(eq(clients.id, client.id));
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
      await saveBrief(db, pm, project.id, "formatting_publishing", { status: "submitted" });
      await setFlowSwitch(db, admin, "welcome_call", { enabled: true });

      const sent: Outgoing[] = [];
      const mailbox: Mailbox = { address: "team@example.com", send: async (mail) => void sent.push(mail), fetchAfter: async () => [] };
      const open = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40), EMAIL_ALLOWLIST: "*", ...ENV };
      const services = (box: Mailbox | null): AgentServices => ({ env: open, mailbox: () => box, ai: () => null, forms: () => null, keepAlive: () => {} });
      const { token } = await startSimulatedSession(db, admin, { projectId: project.id, flow: "welcome_call" }, { env: open });
      const call = (box: Mailbox | null) => callTool(db, { token, tool: "send_form_links", input: {} }, { env: open, services: services(box) });

      await expect(call(mailbox)).resolves.toMatchObject({ sent: true });
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe("client@example.invalid");
      // Only the form that is owed, with the client's own address filled in.
      expect(sent[0].text).toContain("Book Cover Questionnaire");
      expect(sent[0].text).toContain("https://forms.test/cover?e=client%40example.invalid");
      expect(sent[0].text).not.toContain("Formatting");
      // Not twice.
      await expect(call(mailbox)).resolves.toMatchObject({ sent: true });
      expect(sent).toHaveLength(1);
      // With no mailbox, the team is asked to send it and June is told not to say it went.
      await expect(call(null)).resolves.toMatchObject({ sent: false });
      expect((await cardsOf(db, project.id)).some((t) => t.title.startsWith("Send the client their forms"))).toBe(true);
    }));

  it("says nothing is outstanding when every form is in", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const admin = await addStaff(db, "admin");
      await readyForWelcome(db, pm, project.id);
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      await setFlowSwitch(db, admin, "welcome_call", { enabled: true });
      const open = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40), EMAIL_ALLOWLIST: "*", ...ENV };
      const services: AgentServices = { env: open, mailbox: () => null, ai: () => null, forms: () => null, keepAlive: () => {} };
      const { token } = await startSimulatedSession(db, admin, { projectId: project.id, flow: "welcome_call" }, { env: open });
      await expect(callTool(db, { token, tool: "send_form_links", input: {} }, { env: open, services })).resolves.toMatchObject({ sent: false });
    }));
});
