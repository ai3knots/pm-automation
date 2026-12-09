// What a submitted sales handoff creates, who it is accepted from, and what is emailed.
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { briefs, clients, handoffs, projectPlans, projects, tasks, timelineEntries } from "../src/db/schema";
import { acceptHandoff, momentIn, takeHandoff } from "../src/server/forms/handoff";
import type { FormQuestion, FormReply } from "../src/server/forms/google";
import { mayAutoEmail, type Mailbox, type Outgoing } from "../src/server/mail";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const LINKS = {
  GOOGLE_FORM_COVER_LINK: "https://forms.test/cover?e=client@example.invalid",
  GOOGLE_FORM_EDITING_LINK: "https://forms.test/editing?e=client@example.invalid",
  GOOGLE_FORM_FORMATTING_LINK: "https://forms.test/formatting?e=client@example.invalid",
  GOOGLE_FORM_ILLUSTRATION_LINK: "https://forms.test/illustration?e=client@example.invalid",
};

function fakeMailbox() {
  const sent: Outgoing[] = [];
  const mailbox: Mailbox = {
    address: "company@example.com",
    send: async (mail) => void sent.push(mail),
    fetchAfter: async () => [],
  };
  return { mailbox, sent };
}

function submission(senderEmail: string, changes: Record<string, string | string[]> = {}) {
  const answers = {
    "Client Name": "Nadia Rowe",
    "Client Email": `nadia.${randomUUID()}@example.com`,
    "Client Phone": "+1 207 555 0100",
    "Book Title": "Salt Road Home",
    Genre: "Memoir",
    "Package Purchased": ["Nationwide Publishing Plan"],
    "Additional services": ["Illustrations"],
    "Manuscript Status": "Previously edited",
    "Cover Form / Questionnaire": "Not sent yet",
    "Client Expectations": "A calm, steady process.",
    "Promises Made During Sale": "None",
    "Preferred Communication Method": "Phone call",
    "Welcome Call Time": "2031-01-15 14:30",
    "Client Time Zone": "America/Chicago (Central)",
    ...changes,
  };
  const questions: FormQuestion[] = [];
  const reply: FormReply = { id: randomUUID(), submittedAt: new Date(), email: senderEmail, answers: {} };
  Object.entries(answers).forEach(([title, value], index) => {
    questions.push({ id: String(index), title, page: "" });
    reply.answers[String(index)] = [value].flat();
  });
  return { questions, reply, email: String(answers["Client Email"]) };
}

async function projectOf(db: Db, email: string) {
  const [found] = await db
    .select({ project: projects, client: clients })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(clients.email, email));
  return found;
}

describe("a handoff from front sales", () => {
  it("creates the client, project, purchase, briefs, handoff and cards, and emails the forms", () =>
    rolledBack(async (db) => {
      const seller = await addStaff(db, "front_seller");
      const pm = await addStaff(db, "pm");
      const { questions, reply, email } = submission(seller.email);
      const { mailbox, sent } = fakeMailbox();
      const env = { ...LINKS, EMAIL_ALLOWLIST: email, HANDOFF_PM: pm.email, HANDOFF_AM: pm.email };
      const result = await takeHandoff(db, questions, reply, { senderVerified: true, mailbox, env });
      expect(result).toMatchObject({ state: "created", bookTitle: "Salt Road Home", notes: [] });

      const { project, client } = await projectOf(db, email);
      expect(client).toMatchObject({ status: "closed", ownerId: seller.id, timeZone: "America/Chicago" });
      expect(project).toMatchObject({ genre: "Memoir", pmId: pm.id });
      expect(await db.select().from(projectPlans).where(eq(projectPlans.projectId, project.id))).toHaveLength(1);
      const [handoff] = await db.select().from(handoffs).where(eq(handoffs.projectId, project.id));
      expect(handoff).toMatchObject({ status: "draft", promises: [], manuscriptStatus: "previously_edited" });
      expect(handoff.welcomeCallAt?.toISOString()).toBe("2031-01-15T20:30:00.000Z");

      const forms = await db.select().from(briefs).where(eq(briefs.projectId, project.id));
      expect(forms.map((b) => b.status)).toEqual(["sent", "sent", "sent", "sent"]);
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe(email);
      expect(sent[0].text).toContain(`https://forms.test/cover?e=${encodeURIComponent(email)}`);
      const cards = await db.select().from(tasks).where(eq(tasks.projectId, project.id));
      expect(cards.map((c) => c.title.split(":")[0]).sort()).toEqual([
        "Check the client's forms are back",
        "Cover",
        "Editorial review",
        "Formatting",
        "Proofreading",
        "Publishing",
        "Review and confirm the sales handoff",
        "Set dates for the client work",
      ]);
      // The plan's client work is the PM's to date, and starts with no date.
      const standard = cards.filter((c) => c.clientType !== null);
      expect(standard).toHaveLength(5);
      expect(standard.every((c) => c.stage === "todo" && c.dueDate === null)).toBe(true);

      expect(await takeHandoff(db, questions, reply, { senderVerified: true, mailbox, env })).toBeNull();
      expect(sent).toHaveLength(1);
    }));

  it("emails nothing automatically unless the address is on the list", () =>
    rolledBack(async (db) => {
      expect(mayAutoEmail("a@example.com", {})).toBe(false);
      expect(mayAutoEmail("a@example.com", { EMAIL_ALLOWLIST: "*" })).toBe(true);
      const seller = await addStaff(db, "front_seller");
      const { questions, reply, email } = submission(seller.email);
      const { mailbox, sent } = fakeMailbox();
      const result = await takeHandoff(db, questions, reply, { senderVerified: true, mailbox, env: LINKS });
      expect(result).toMatchObject({ state: "created", email: { held: expect.stringContaining("EMAIL_ALLOWLIST") } });
      expect(sent).toEqual([]);
      const { project } = await projectOf(db, email);
      const forms = await db.select().from(briefs).where(eq(briefs.projectId, project.id));
      expect(new Set(forms.map((b) => b.status))).toEqual(new Set(["not_sent"]));
      const cards = await db.select().from(tasks).where(eq(tasks.projectId, project.id));
      expect(cards.map((c) => c.title.split(":")[0])).toContain("Send the client their form links");
    }));

  it("is held from a stranger or an unverified address until a person accepts it", () =>
    rolledBack(async (db) => {
      const head = await addStaff(db, "front_sale_head");
      const worker = await addStaff(db, "employee");
      for (const [sender, senderVerified] of [
        ["stranger@example.net", true],
        [worker.email, true],
        [head.email, false],
      ] as const) {
        const { questions, reply, email } = submission(sender);
        const result = await takeHandoff(db, questions, reply, { senderVerified, env: LINKS });
        expect(result?.state).toBe("held");
        expect(await projectOf(db, email)).toBeUndefined();
        await expect(acceptHandoff(db, result!.id, worker.email, { env: LINKS })).rejects.toMatchObject({ status: 403 });
        expect(await acceptHandoff(db, result!.id, head.email, { env: LINKS })).toMatchObject({ state: "created" });
        await expect(acceptHandoff(db, result!.id, head.email, { env: LINKS })).rejects.toMatchObject({ status: 409 });
      }
    }));

  it("makes no second project for the same book, and nothing at all when one part fails", () =>
    rolledBack(async (db) => {
      const seller = await addStaff(db, "front_seller");
      const first = submission(seller.email);
      await takeHandoff(db, first.questions, first.reply, { senderVerified: true, env: LINKS });
      const again = submission(seller.email, { "Client Email": first.email });
      expect(await takeHandoff(db, again.questions, again.reply, { senderVerified: true, env: LINKS }))
        .toMatchObject({ state: "held", reason: expect.stringContaining("already has a project") });

      const bad = submission(seller.email, { "Book Title": "x".repeat(2000) });
      expect(await takeHandoff(db, bad.questions, bad.reply, { senderVerified: true, env: LINKS }))
        .toMatchObject({ state: "held" });
      expect(await db.select().from(clients).where(eq(clients.email, bad.email))).toEqual([]);
    }));

  it("keeps no password typed into it, and reads local times across a clock change", () =>
    rolledBack(async (db) => {
      const seller = await addStaff(db, "front_seller");
      const { questions, reply, email } = submission(seller.email, {
        "Client Expectations": "Her password is trapdoor99",
      });
      await takeHandoff(db, questions, reply, { senderVerified: true, env: LINKS });
      const { project } = await projectOf(db, email);
      const everything = JSON.stringify([
        await db.select().from(handoffs).where(eq(handoffs.projectId, project.id)),
        await db.select().from(timelineEntries).where(and(eq(timelineEntries.projectId, project.id))),
      ]);
      expect(everything).not.toContain("trapdoor99");
      expect(momentIn("2031-07-15 09:00", "America/New_York")?.toISOString()).toBe("2031-07-15T13:00:00.000Z");
      expect(momentIn("2031-01-15 09:00", "America/New_York")?.toISOString()).toBe("2031-01-15T14:00:00.000Z");
    }));
});
