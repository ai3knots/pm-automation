// What a submitted sales handoff creates, who it is accepted from, and what is emailed.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { brands, briefs, clients, handoffs, projectPlans, projects, tasks, timelineEntries } from "../src/db/schema";
import { handoffFromAnswers } from "../src/server/forms/handoff";
import { acceptHandoff, listHeldHandoffs, takeHandoff } from "../src/server/forms/handoff";
import { confirmHandoff } from "../src/server/handoff";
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
    "Cover Form": "Sent to the client",
    "Editing and Proofreading Form": "Sent to the client",
    "Formatting and Publishing Form": "Not sent",
    "Illustration Form": "Already received from the client",
    "How Firm Is the Date": "No deadline",
    "Deliverables Promised": "None",
    "Revision Terms": "As in the plan",
    "Payment Status": "Paid in full",
    "Risk Flags": ["None"],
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

/** Every question the parser reads, by the words its title begins with. */
const TITLES = [
  "Client Name", "Client Email", "Client Phone", "Book Title", "Genre", "Package Purchased",
  "Manuscript Status", "Manuscript Word Count",
  "Cover Form", "Editing and Proofreading Form", "Formatting and Publishing Form", "Illustration Form",
  "Target Date", "How Firm Is the Date",
  "Deliverables Promised", "Revision Terms", "Add-ons Discussed",
  "Payment Status", "Work May Start Before Final Payment",
  "Risk Flags", "Needs PM Sign-off", "Sign-off Note",
  "Client Time Zone",
];

describe("a handoff from front sales", () => {
  it("creates the client, project, purchase, handoff, forms decision and cards, and emails nothing", () =>
    rolledBack(async (db) => {
      const seller = await addStaff(db, "front_seller");
      const pm = await addStaff(db, "pm");
      await db.insert(brands).values({ slug: "test-house", name: "Test House" });
      const { questions, reply, email } = submission(seller.email);
      const { mailbox, sent } = fakeMailbox();
      const env = { ...LINKS, EMAIL_ALLOWLIST: email, HANDOFF_PM: pm.email, HANDOFF_AM: pm.email, HANDOFF_BRAND: "test-house" };
      const result = await takeHandoff(db, questions, reply, { senderVerified: true, mailbox, env });
      expect(result).toMatchObject({ state: "created", bookTitle: "Salt Road Home", notes: [] });

      const { project, client } = await projectOf(db, email);
      expect(client).toMatchObject({ status: "closed", ownerId: seller.id, timeZone: "America/Chicago" });
      expect(project).toMatchObject({ genre: "Memoir", pmId: pm.id });
      expect(await db.select().from(projectPlans).where(eq(projectPlans.projectId, project.id))).toHaveLength(1);
      // Complete, so it went to the PM at once.
      const [handoff] = await db.select().from(handoffs).where(eq(handoffs.projectId, project.id));
      expect(handoff).toMatchObject({
        status: "confirmed",
        source: "google_form",
        manuscriptStatus: "previously_edited",
        dateFlexibility: "none",
        revisionTerms: "plan_default",
        submittedById: seller.id,
      });

      // Only what sales said it sent is tracked. Nothing is emailed again.
      const forms = await db.select().from(briefs).where(eq(briefs.projectId, project.id));
      expect(Object.fromEntries(forms.map((b) => [b.type, b.status]))).toEqual({
        cover_design: "sent",
        editing_proofreading: "sent",
        formatting_publishing: "not_needed",
        illustration: "submitted",
      });
      expect(sent).toEqual([]);

      const cards = await db.select().from(tasks).where(eq(tasks.projectId, project.id));
      expect(cards.map((c) => c.title.split(":")[0]).sort()).toEqual([
        "Cover",
        "Editorial review",
        "Formatting",
        "Proofreading",
        "Publishing",
        "Set dates for the client work",
      ]);
      // The plan's client work is the PM's to date, and starts with no date.
      const standard = cards.filter((c) => c.clientType !== null);
      expect(standard).toHaveLength(5);
      expect(standard.every((c) => c.stage === "onboarded" && c.dueDate === null)).toBe(true);

      expect(await takeHandoff(db, questions, reply, { senderVerified: true, mailbox, env })).toBeNull();
      expect(sent).toEqual([]);
    }));

  it("leaves a review card only when a person must decide, and closes it when they accept", () =>
    rolledBack(async (db) => {
      const seller = await addStaff(db, "front_seller");
      const pm = await addStaff(db, "pm");
      const send = async (changes: Record<string, string>) => {
        const { questions, reply, email } = submission(seller.email, changes);
        await takeHandoff(db, questions, reply, { senderVerified: true, env: { HANDOFF_PM: pm.email } });
        return (await projectOf(db, email)).project;
      };
      const review = async (projectId: string) =>
        (await db.select().from(tasks).where(eq(tasks.projectId, projectId))).filter((t) => t.title.startsWith("Review and confirm"));

      const promised = await send({ "Deliverables Promised": "A trailer video" });
      expect(await review(promised.id)).toMatchObject([{ stage: "todo", assigneeId: pm.id }]);
      await confirmHandoff(db, pm, promised.id);
      expect(await review(promised.id)).toMatchObject([{ stage: "completed" }]);

      const unfinished = await send({ "Payment Status": "" });
      expect((await review(unfinished.id))[0].description).toContain("Still missing: Payment Status");
    }));

  it("shows a held one with its reason until someone accepts it", () =>
    rolledBack(async (db) => {
      const pm = await addStaff(db, "pm");
      const { questions, reply } = submission("stranger@example.com");
      await takeHandoff(db, questions, reply, { senderVerified: true, env: {} });
      const mine = async () => (await listHeldHandoffs(db)).filter((h) => h.submittedBy === "stranger@example.com");
      const [held] = await mine();
      expect(held).toMatchObject({ clientName: "Nadia Rowe", bookTitle: "Salt Road Home" });
      expect(held.reason).toContain("not a staff member who works leads");
      expect(await acceptHandoff(db, held.id, pm.email, { env: {} })).toMatchObject({ state: "created" });
      expect(await mine()).toEqual([]);
    }));

  it("emails nothing automatically unless the address is on the list", () => {
    expect(mayAutoEmail("a@example.com", {})).toBe(false);
    expect(mayAutoEmail("a@example.com", { EMAIL_ALLOWLIST: "*" })).toBe(true);
  });

  it("reads every answer into the handoff, leaving out what was not answered", () => {
    const answers = [
      ["Manuscript Status", "Complete, not edited"],
      ["Manuscript Word Count", "62,000"],
      ["Cover Form", "Sent to the client"],
      ["Target Date", "2027-03-01"],
      ["How Firm Is the Date", "Fixed"],
      ["Deliverables Promised", "Cover design\nProofreading"],
      ["Revision Terms", "Unlimited, promised verbally"],
      ["Add-ons Discussed", "Audiobook - hot\nTranslation"],
      ["Payment Status", "Deposit paid, balance due"],
      ["Work May Start Before Final Payment", "No"],
      ["Risk Flags", ["Price sensitive", "Needs reassurance"]],
      ["Needs PM Sign-off", "Yes"],
    ].map(([question, values]) => ({ question: question as string, values: [values].flat() as string[] }));
    expect(handoffFromAnswers(answers)).toEqual({
      manuscriptStatus: "complete_unedited",
      manuscriptWordCount: 62000,
      forms: { cover_design: "sent" },
      targetDate: "2027-03-01",
      dateFlexibility: "fixed",
      deliverablesPromised: ["Cover design", "Proofreading"],
      revisionTerms: "unlimited_verbal",
      addons: [
        { name: "Audiobook", interest: "hot" },
        { name: "Translation", interest: "warm" },
      ],
      paymentStatus: "deposit_balance_due",
      workMayStartUnpaid: false,
      riskFlags: ["price_sensitive", "needs_reassurance"],
      needsSignoff: true,
    });
  });

  it("asks every question in the Google script that the parser reads", () => {
    const script = "docs/google-forms/create-forms.gs";
    // The script is kept out of the repository with the rest of docs/, so a clone has none to check.
    if (!existsSync(script)) return;
    const handoffForm = readFileSync(script, "utf8").split("function handoffForm")[1]?.split("function coverForm")[0] ?? "";
    for (const title of TITLES) expect(handoffForm, title).toContain(`"${title}"`);
  });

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

  it("keeps no password typed into it, typed into it", () =>
    rolledBack(async (db) => {
      const seller = await addStaff(db, "front_seller");
      const { questions, reply, email } = submission(seller.email, {
        "Deliverables Promised": "Her password is trapdoor99",
      });
      await takeHandoff(db, questions, reply, { senderVerified: true, env: LINKS });
      const { project } = await projectOf(db, email);
      const everything = JSON.stringify([
        await db.select().from(handoffs).where(eq(handoffs.projectId, project.id)),
        await db.select().from(timelineEntries).where(and(eq(timelineEntries.projectId, project.id))),
      ]);
      expect(everything).not.toContain("trapdoor99");
    }));
});
