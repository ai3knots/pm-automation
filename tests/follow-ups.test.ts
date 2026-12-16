// What a client asks June to email them: noted on the call, sent after it through the same
// gate as every email the AI writes. A plan summary always waits for a person.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { agentProposals, agentSessions, callFollowUps, clients, emails, tasks } from "../src/db/schema";
import type { CallDigest } from "../src/lib/june";
import { createSession } from "../src/server/agent/sessions";
import type { AgentServices } from "../src/server/agent/services";
import { setMaster, setMode } from "../src/server/ai/autopilot";
import { CHECKER_PROMPT } from "../src/server/ai/checker";
import { PLAN_SUMMARY_WAITS, requestFollowUp, sendCallFollowUps, standardFor } from "../src/server/ai/follow-ups";
import { checkOutboundText } from "../src/lib/ai-outreach";
import { WRITER_PROMPT } from "../src/server/ai/outreach";
import type { AiProvider } from "../src/server/ai/provider";
import { updateLead } from "../src/server/leads";
import type { Mailbox, Outgoing } from "../src/server/mail";
import { addPlan } from "../src/server/plans";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// A Wednesday morning, in business hours. The business zone is UTC here.
const NOW = new Date("2026-11-04T10:00:00Z");
const ENV = {
  AI_ENABLED: "true",
  AI_AUTONOMY: "true",
  EMAIL_ALLOWLIST: "client@example.invalid",
  BUSINESS_HOURS: "09:00-18:00",
  GOOGLE_FORM_COVER_LINK: "https://forms.test/cover?e=client@example.invalid",
};
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

/** A writer that sends what it is asked to, and a checker that passes it. */
function writer(body: string, checked: string[] = []) {
  const provider: AiProvider = {
    async generate(request) {
      if (request.system === CHECKER_PROMPT) checked.push(request.input);
      const answer =
        request.system === WRITER_PROMPT
          ? {
              actions: [
                { type: "send_email", intent: "nudge", subject: "From our call", body, rationale: "They asked on the call.", evidence: [] },
              ],
            }
          : request.system === CHECKER_PROMPT
            ? { safe_to_send: true, problems: [] }
            : (() => {
                throw new Error("unexpected prompt");
              })();
      return { text: JSON.stringify(answer), inputTokens: 10, outputTokens: 5 };
    },
  };
  return provider;
}

function services(provider: AiProvider | null) {
  const sent: Outgoing[] = [];
  const box: Mailbox = { address: "company@example.com", send: async (mail) => void sent.push(mail), fetchAfter: async () => [] };
  const made: AgentServices = {
    env: ENV,
    mailbox: () => box,
    ai: () => (provider ? { provider, config: CONFIG } : null),
    forms: () => null,
    keepAlive: () => {},
  };
  return { services: made, sent };
}

async function setUp(db: Db) {
  const made = await addManagedProject(db, "The Lighthouse Keeper");
  const admin = await addStaff(db, "admin");
  await updateLead(db, made.pm, made.client.id, { email: "client@example.invalid" });
  await db.update(clients).set({ timeZone: "UTC" }).where(eq(clients.id, made.client.id));
  await setMaster(db, admin, { enabled: true });
  const { session } = await createSession(db, {
    projectId: made.project.id,
    flow: "all_in_one",
    mode: "phone",
    verification: "verified",
    now: NOW,
  });
  const end = (at: Date, digest: CallDigest | null = null) =>
    db.update(agentSessions).set({ endedAt: at, endReason: "completed", digest }).where(eq(agentSessions.id, session.id));
  return { ...made, admin, session, end };
}

describe("asking on a call", () => {
  it("notes it once and says what June may promise, by the switch", () =>
    rolledBack(async (db) => {
      const { session, admin, project } = await setUp(db);
      const { services: s } = services(null);
      await expect(requestFollowUp(db, session, s, { kind: "reply_thread", detail: "my chapter three" }, NOW)).resolves.toMatchObject({
        emailed: true,
        say: "I've noted that. The team will check it and email it to you.",
      });
      await expect(requestFollowUp(db, session, s, { kind: "reply_thread" }, NOW)).resolves.toMatchObject({
        say: "That's already noted to be sent after our call.",
      });
      await setMode(db, admin, "call_follow_up", { mode: "suggest" });
      await expect(requestFollowUp(db, session, s, { kind: "recap" }, NOW)).resolves.toMatchObject({
        say: "I've noted that. The team will check it and email it to you.",
      });
      expect(await db.select().from(callFollowUps).where(eq(callFollowUps.projectId, project.id))).toHaveLength(2);
    }));

  it("hands it to the team when it can't be emailed", () =>
    rolledBack(async (db) => {
      const { session, admin, project } = await setUp(db);
      const { services: s } = services(null);
      // No form named, and no plan on record.
      await expect(requestFollowUp(db, session, s, { kind: "form_link" }, NOW)).resolves.toMatchObject({ emailed: false });
      await expect(requestFollowUp(db, session, s, { kind: "plan_summary" }, NOW)).resolves.toMatchObject({ emailed: false });
      await setMode(db, admin, "call_follow_up", { mode: "off" });
      await expect(requestFollowUp(db, session, s, { kind: "recap" }, NOW)).resolves.toMatchObject({
        emailed: false,
        say: "I've passed that on to the team.",
      });
      expect(await db.select().from(callFollowUps)).toHaveLength(0);
      const cards = (await db.select().from(tasks).where(eq(tasks.projectId, project.id))).map((t) => t.title);
      expect(cards).toEqual(
        expect.arrayContaining([
          "Send the client the link to a form",
          "Send the client a summary of what their plan includes",
          "Send the client a recap of the call",
        ]),
      );
    }));
});

describe("after the call", () => {
  it("writes plain texts that pass the same wording check as every AI email", () =>
    rolledBack(async (db) => {
      const { session, end, pm, project } = await setUp(db);
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      const { services: s } = services(null);
      await requestFollowUp(db, session, s, { kind: "recap" }, NOW);
      await requestFollowUp(db, session, s, { kind: "form_link", briefType: "cover_design" }, NOW);
      await requestFollowUp(db, session, s, { kind: "reply_thread", detail: "my corrected chapter three" }, NOW);
      await requestFollowUp(db, session, s, { kind: "plan_summary" }, NOW);
      await end(NOW, { summary: "", topics: [], confirmed: [], weSaidWeWould: ["Check whether the cover can start sooner"], openQuestions: [], mood: "positive" });
      const [ended] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id));
      const rows = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
      expect(rows).toHaveLength(4);
      for (const row of rows) {
        const standard = (await standardFor(db, row, ended, ENV))!;
        const links = standard.text.match(/https:\/\/\S+/g) ?? [];
        const checked = checkOutboundText(`${standard.subject}\n${standard.text}`, { facts: standard.text, allowedLinks: links });
        expect({ kind: row.kind, ...checked }).toEqual({ kind: row.kind, ok: true, problems: [] });
        if (row.kind === "reply_thread") expect(standard.text).toContain("with your corrected chapter three");
      }
    }));

  it("sends what was asked for once the call is over, to the client's own address", () =>
    rolledBack(async (db) => {
      const { session, end } = await setUp(db);
      const checked: string[] = [];
      const { services: s, sent } = services(writer("Hello Ada, here is the email to reply to with your corrected chapter three.", checked));
      await requestFollowUp(db, session, s, { kind: "reply_thread", detail: "your corrected chapter three" }, NOW);
      // Not while the call is going on.
      expect(await sendCallFollowUps(db, s, NOW)).toBe(0);
      await end(NOW);
      expect(await sendCallFollowUps(db, s, NOW)).toBe(1);
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe("client@example.invalid");
      // The second check is told the client asked for it, and what for.
      expect(checked[0]).toContain("the client asked for it");
      expect(checked[0]).toContain("an email to reply to: your corrected chapter three");
      const [row] = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
      expect(row.state).toBe("sent");
      const [mail] = await db.select().from(emails).where(eq(emails.id, row.emailId!));
      expect(mail).toMatchObject({ state: "sent", automatic: true });
    }));

  it("asked for after hours, waits and goes by itself the next morning, not to a person", () =>
    rolledBack(async (db) => {
      const { session, end } = await setUp(db);
      const evening = new Date("2026-11-04T20:00:00Z");
      const morning = new Date("2026-11-05T09:30:00Z");
      const { services: s, sent } = services(writer("Hello Ada, here is the email to reply to with your corrected chapter three."));
      await requestFollowUp(db, session, s, { kind: "reply_thread", detail: "your corrected chapter three" }, evening);
      await end(evening);
      await sendCallFollowUps(db, s, evening);
      expect(sent).toHaveLength(0);
      let [row] = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
      expect(row.state).toBe("waiting");
      expect(await db.select().from(agentProposals).where(eq(agentProposals.projectId, row.projectId))).toHaveLength(0);

      await sendCallFollowUps(db, s, morning);
      expect(sent).toHaveLength(1);
      [row] = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
      expect(row.state).toBe("sent");
    }));

  it("sends from a call nothing closed again, once its time has run out", () =>
    rolledBack(async (db) => {
      const { session } = await setUp(db);
      const { services: s, sent } = services(writer("Hello Ada, here is the email to reply to with your corrected chapter three."));
      await requestFollowUp(db, session, s, { kind: "reply_thread", detail: "your corrected chapter three" }, NOW);
      expect(await sendCallFollowUps(db, s, new Date(NOW.getTime() + 30 * 60_000))).toBe(0);
      expect(await sendCallFollowUps(db, s, new Date(session.expiresAt.getTime() + 60_000))).toBe(1);
      expect(sent).toHaveLength(1);
    }));

  it("never emails from a simulated call", () =>
    rolledBack(async (db) => {
      const { session, end } = await setUp(db);
      await db.update(agentSessions).set({ mode: "simulated" }).where(eq(agentSessions.id, session.id));
      const { services: s, sent } = services(writer("Hello Ada, here is the email to reply to.", []));
      await requestFollowUp(db, session, s, { kind: "reply_thread", detail: "your corrected chapter three" }, NOW);
      await end(NOW);
      await sendCallFollowUps(db, s, NOW);
      expect(sent).toHaveLength(0);
      const [row] = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
      expect(row.state).toBe("stopped");
    }));

  it("waits a while for the call's digest before writing the recap", () =>
    rolledBack(async (db) => {
      const { session, end } = await setUp(db);
      const { services: s } = services(writer("Hello Ada, thanks for the call. The team is checking your cover."));
      await requestFollowUp(db, session, s, { kind: "recap" }, NOW);
      await end(NOW);
      expect(await sendCallFollowUps(db, s, new Date(NOW.getTime() + 5 * 60_000))).toBe(0);
      expect(await sendCallFollowUps(db, s, new Date(NOW.getTime() + 21 * 60_000))).toBe(1);
    }));

  it("always leaves a plan summary for a person, with no prices", () =>
    rolledBack(async (db) => {
      const { session, end, pm, project } = await setUp(db);
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter", agreedPriceCents: 120_000 });
      const { services: s, sent } = services(writer("Hello Ada, here is what your plan includes."));
      await requestFollowUp(db, session, s, { kind: "plan_summary" }, NOW);
      await end(NOW);
      await sendCallFollowUps(db, s, NOW);
      expect(sent).toHaveLength(0);
      const [row] = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
      expect(row.state).toBe("queued");
      const [draft] = await db.select().from(agentProposals).where(eq(agentProposals.id, row.proposalId!));
      expect(JSON.stringify(draft.payload)).toContain(PLAN_SUMMARY_WAITS);
      expect(JSON.stringify(draft.payload)).not.toMatch(/\$|1,?200/);
    }));

  it("leaves the plain text for a person when the AI is off", () =>
    rolledBack(async (db) => {
      const { session, end } = await setUp(db);
      const on = services(writer("unused"));
      await requestFollowUp(db, session, on.services, { kind: "form_link", briefType: "cover_design" }, NOW);
      await end(NOW);
      const off = services(null);
      await sendCallFollowUps(db, off.services, NOW);
      const [row] = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
      expect(row.state).toBe("queued");
      const [draft] = await db.select().from(agentProposals).where(eq(agentProposals.id, row.proposalId!));
      expect(draft.payload).toMatchObject({
        kind: "email_draft",
        to: "client@example.invalid",
        text: expect.stringContaining("https://forms.test/cover") as unknown,
      });
    }));
});

describe("across calls", () => {
  it("does not send again what an earlier call already asked for, and says when it went", () =>
    rolledBack(async (db) => {
      const { session, project } = await setUp(db);
      const { services: s } = services(null);
      await requestFollowUp(db, session, s, { kind: "form_link", briefType: "cover_design" }, NOW);
      await db.update(callFollowUps).set({ state: "sent" }).where(eq(callFollowUps.projectId, project.id));
      const { session: later } = await createSession(db, { projectId: project.id, flow: "all_in_one", mode: "phone", verification: "verified", now: NOW });
      await expect(requestFollowUp(db, later, s, { kind: "form_link", briefType: "cover_design" }, NOW)).resolves.toMatchObject({
        emailed: false,
        alreadySent: "2026-11-04",
      });
      // Another form, or a recap of this call, is its own email.
      await expect(requestFollowUp(db, later, s, { kind: "recap" }, NOW)).resolves.toMatchObject({ emailed: true });
      expect(await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, later.id))).toHaveLength(1);
    }));

  it("never says in its own words that something will be done or is on its way", () =>
    rolledBack(async (db) => {
      const { session, admin } = await setUp(db);
      const { services: s } = services(null);
      const said: string[] = [];
      for (const kind of ["recap", "reply_thread"] as const) said.push(((await requestFollowUp(db, session, s, { kind }, NOW)) as { say: string }).say);
      await setMode(db, admin, "call_follow_up", { mode: "off" });
      const { session: off } = await createSession(db, { projectId: session.projectId, flow: "all_in_one", mode: "phone", verification: "verified", now: NOW });
      said.push(((await requestFollowUp(db, off, s, { kind: "recap" }, NOW)) as { say: string }).say);
      for (const line of said) {
        expect(line).not.toMatch(/on its way|will be (sent|made|done)|definitely|by (today|tomorrow|monday|friday)/i);
        expect(checkOutboundText(line, { facts: "" }).problems.filter((p) => /contains/.test(p))).toEqual([]);
      }
    }));
});
