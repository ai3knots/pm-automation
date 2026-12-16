// What June and the CRM's AI may say about how the company works: one short answer per
// topic, written plainly, with no prices, counts, dates or promises. Drafts are never
// used. Only an admin's approval makes an entry something either agent can say, and the
// same approved words go to June (her knowledge base in ElevenLabs) and to the email writer.
import { asc, eq } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../db/client";
import { knowledgeEntries } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { KNOWLEDGE_AUDIENCES, KNOWLEDGE_LIMITS, type KnowledgeAudience, type KnowledgeEntryDto } from "../lib/knowledge";
import { isAdmin } from "../lib/roles";
import { holdsSecret } from "../lib/screen";
import { AppError } from "./errors";
import { parse } from "./validation";

const ONLY_ADMIN = "Only an admin can approve what June and the AI say about how we work";

/** Why this wording may not be said to a client, or null. */
export function knowledgeProblem(text: string) {
  // Saying we never ask for a password is fine; a password written out is not.
  if (holdsSecret(text)) return "That reads like private details";
  if (/https?:\/\/|www\.|[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) return "Leave out links and addresses";
  if (/[$€£]|\b\d+\s*(?:%|percent|dollars?|usd)\b/i.test(text)) return "Leave out prices and amounts";
  if (/\b(guarantee\w*|bestsell\w*|refund\w*|discount\w*|free of charge|definitely|promise\w*)\b/i.test(text)) {
    return "Leave out guarantees, refunds, discounts and promises";
  }
  if (/\b\d+\s*(?:business\s+)?(?:days?|weeks?|months?|hours?|rounds?)\b/i.test(text)) {
    return "Leave out how long things take and how many rounds there are: those depend on the plan";
  }
  return null;
}

const toDto = (row: typeof knowledgeEntries.$inferSelect): KnowledgeEntryDto => ({
  id: row.id,
  topic: row.topic,
  audience: row.audience,
  question: row.question,
  answer: row.answer,
  state: row.state,
  draftedByAi: row.draftedByAi,
  approvedAt: row.approvedAt?.toISOString() ?? null,
  updatedAt: row.updatedAt.toISOString(),
});

export async function listKnowledge(db: Db): Promise<KnowledgeEntryDto[]> {
  const rows = await db.select().from(knowledgeEntries).orderBy(asc(knowledgeEntries.topic));
  return rows.map(toDto);
}

/** What an agent may use: approved entries only, for that audience (staff also see client-safe ones). */
export async function approvedKnowledge(db: Db, audience: KnowledgeAudience = "client_safe") {
  const rows = await db.select().from(knowledgeEntries).where(eq(knowledgeEntries.state, "approved")).orderBy(asc(knowledgeEntries.topic));
  return rows
    .filter((r) => audience === "staff" || r.audience === "client_safe")
    .map((r) => ({ topic: r.topic, question: r.question, answer: r.answer }));
}

/** The approved entries as a block for a prompt. Empty when none are approved. */
export function knowledgeBlock(entries: { topic: string; question: string; answer: string }[]) {
  if (entries.length === 0) return "";
  return [
    "APPROVED KNOWLEDGE (the only words you may use to explain how we work; if a question is not covered, say the team will explain):",
    ...entries.map((e) => `- ${e.question} ${e.answer}`),
  ].join("\n");
}

/**
 * Every approved entry, staff-only ones too, as a block for the CRM's own readings of a book
 * (analysis, progress, the briefing): the company's normal process, so it is not flagged as a
 * problem. Empty when none are approved.
 */
export async function staffKnowledgeBlock(db: Db) {
  const entries = await approvedKnowledge(db, "staff");
  if (entries.length === 0) return "";
  return [
    "HOW WE WORK (approved by an admin; this is the company's normal process, so do not flag it as a problem or suggest work it already covers):",
    ...entries.map((e) => `- ${e.question} ${e.answer}`),
  ].join("\n");
}

const save = z.strictObject({
  topic: z.string().trim().min(2).max(60).regex(/^[a-z0-9_]+$/, "Use lower case letters, numbers and _"),
  audience: z.enum(KNOWLEDGE_AUDIENCES),
  question: z.string().trim().min(5).max(KNOWLEDGE_LIMITS.question),
  answer: z.string().trim().min(5).max(KNOWLEDGE_LIMITS.answer),
  state: z.enum(["draft", "approved", "retired"]),
});

/** An admin writes, edits, approves or retires an entry. */
export async function saveKnowledge(db: Db, actor: StaffDto, input: unknown, now = new Date()) {
  if (!isAdmin(actor.role)) throw new AppError(403, ONLY_ADMIN);
  const values = parse(save, input);
  if (values.audience === "client_safe" && values.state === "approved") {
    const problem = knowledgeProblem(`${values.question} ${values.answer}`);
    if (problem) throw new AppError(400, problem);
  }
  const approval =
    values.state === "approved"
      ? { approvedById: actor.id, approvedAt: now }
      : { approvedById: null, approvedAt: null };
  await db
    .insert(knowledgeEntries)
    .values({ ...values, ...approval, draftedByAi: false, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: knowledgeEntries.topic,
      set: { audience: values.audience, question: values.question, answer: values.answer, state: values.state, ...approval, updatedAt: now },
    });
}

/** An admin approves every draft as it stands. Each must still pass the wording rules. */
export async function approveAllKnowledge(db: Db, actor: StaffDto, now = new Date()) {
  if (!isAdmin(actor.role)) throw new AppError(403, ONLY_ADMIN);
  const drafts = await db.select().from(knowledgeEntries).where(eq(knowledgeEntries.state, "draft"));
  let approved = 0;
  let left = 0;
  for (const d of drafts) {
    if (d.audience === "client_safe" && knowledgeProblem(`${d.question} ${d.answer}`)) {
      left += 1;
      continue;
    }
    await db
      .update(knowledgeEntries)
      .set({ state: "approved", approvedById: actor.id, approvedAt: now, updatedAt: now })
      .where(eq(knowledgeEntries.id, d.id));
    approved += 1;
  }
  return { approved, left };
}

/**
 * First drafts, for an admin to read and approve. General words only: what a plan includes,
 * how long things take and how many rounds there are depend on the client's own plan, and
 * those are for the PM to say.
 */
export const KNOWLEDGE_SEED: { topic: string; audience: KnowledgeAudience; question: string; answer: string }[] = [
  {
    topic: "company_services",
    audience: "client_safe",
    question: "What does the company do?",
    answer:
      "We help authors turn a manuscript into a published book: writing support, editing and proofreading, cover design, illustrations, formatting, publishing on the platforms in their plan, and marketing, websites and animation for those who chose them.",
  },
  {
    topic: "team_pm_am",
    audience: "client_safe",
    question: "Who looks after my book?",
    answer:
      "Every book has a Project Manager, who looks after the work and its quality, and an Account Manager, who looks after you and your goals for the book. If one is away, the other can see your project and help.",
  },
  {
    topic: "who_is_june",
    audience: "client_safe",
    question: "Who is June?",
    answer:
      "June is the company's AI assistant. She can tell you where your book stands, take your questions and feedback to the team, and have things emailed to you. She cannot change anything herself: your Project Manager or Account Manager does that.",
  },
  {
    topic: "call_recording",
    audience: "client_safe",
    question: "Is this call recorded?",
    answer:
      "The call is written down for our records so the team can follow up on what you asked. No audio is kept, and the written copy is removed after a while.",
  },
  {
    topic: "never_passwords",
    audience: "client_safe",
    question: "Will you ask for my passwords?",
    answer:
      "No. We never need them, and nobody from the company will ask for a password or a sign-in code on a call or by email. If anyone does, please do not share it, and let your Account Manager know.",
  },
  {
    topic: "stage_onboarding",
    audience: "client_safe",
    question: "What happens during onboarding?",
    answer:
      "Onboarding is where we gather what the team needs to start: your manuscript or notes, and the brief forms for the services in your plan. Once those are in, the work moves into production.",
  },
  {
    topic: "stage_production",
    audience: "client_safe",
    question: "What happens during production?",
    answer:
      "Production is where the main work happens, such as editing, cover design and illustrations. Each piece is checked by the team before it is sent to you to review.",
  },
  {
    topic: "stage_finalization",
    audience: "client_safe",
    question: "What happens during finalization?",
    answer:
      "Finalization is where your approved text and cover are put together into the finished files for the formats in your plan.",
  },
  {
    topic: "stage_assessment",
    audience: "client_safe",
    question: "What happens during assessment?",
    answer:
      "Assessment is the last check before publishing: the team makes sure the finished files are right and that you are happy with them.",
  },
  {
    topic: "stage_publishing",
    audience: "client_safe",
    question: "What happens during publishing?",
    answer:
      "Publishing is where your book is set up on the platforms in your plan. Once a platform has reviewed and accepted it, the book goes live there.",
  },
  {
    topic: "stage_published",
    audience: "client_safe",
    question: "My book is published. What now?",
    answer:
      "Your book is live. Your Account Manager can talk you through what comes next for it, such as marketing, another format or your next book.",
  },
  {
    topic: "brief_forms",
    audience: "client_safe",
    question: "What are the brief forms for?",
    answer:
      "Each brief form gathers what one part of the team needs from you, so the work matches what you have in mind. The sooner a form is in, the sooner that part of the work can start.",
  },
  {
    topic: "brief_cover",
    audience: "client_safe",
    question: "What is the cover design brief?",
    answer:
      "It asks about the look and feel you want for your cover, such as mood, colours, images you like and covers you admire, so the designer can start from your ideas.",
  },
  {
    topic: "brief_editing",
    audience: "client_safe",
    question: "What is the editing and proofreading brief?",
    answer:
      "It tells the editor about your book and how you would like it edited, for example which spelling to use and anything the editor should leave as it is.",
  },
  {
    topic: "brief_formatting",
    audience: "client_safe",
    question: "What is the formatting and publishing brief?",
    answer:
      "It gathers what is needed to lay out and publish your book, such as the formats you want and the details that appear on the book's pages and listings.",
  },
  {
    topic: "brief_illustration",
    audience: "client_safe",
    question: "What is the illustrations brief?",
    answer:
      "It tells the illustrator what you would like drawn, the style you like and where the pictures go in the book.",
  },
  {
    topic: "revisions",
    audience: "client_safe",
    question: "How do revisions work?",
    answer:
      "When we send you a piece of work, you can approve it or tell us what you would like changed. Your feedback goes to the team, who review it and come back to you. Revisions are unlimited, and your Project Manager can walk you through any step.",
  },
  {
    topic: "giving_feedback",
    audience: "client_safe",
    question: "How do I give feedback?",
    answer:
      "You can reply to the email we sent the work with, or tell June or your Project Manager on a call. Being specific helps, for example which page or which part of the cover.",
  },
  {
    topic: "sending_files",
    audience: "client_safe",
    question: "How do I send you files?",
    answer:
      "Reply to an email from us and attach the file. If it is too large to attach, ask and we will send you another way to share it.",
  },
  {
    topic: "listings_isbn",
    audience: "client_safe",
    question: "What are an ISBN and an ASIN?",
    answer:
      "An ISBN is the number that identifies a book edition. An ASIN is the number Amazon gives a product on its store. Your listing uses them so readers and stores find the right book.",
  },
  {
    topic: "listing_changes",
    audience: "client_safe",
    question: "Something on my book's listing looks wrong. What do I do?",
    answer:
      "Tell June or your Project Manager what looks wrong. The team checks the listing against our records and looks into it. Please do not change your platform account yourself without speaking to us first.",
  },
  {
    topic: "prices_plans",
    audience: "client_safe",
    question: "Can you tell me about prices or other services?",
    answer:
      "Your Account Manager is the right person for anything about prices, plans or other services, and will be glad to talk it through.",
  },
  {
    topic: "dates_timelines",
    audience: "client_safe",
    question: "When will my work be ready?",
    answer:
      "Dates depend on the work and your plan. When the team has confirmed a date it is shared with you; if one is not confirmed yet, your Project Manager will let you know.",
  },
  {
    topic: "stop_calls",
    audience: "client_safe",
    question: "Can I stop these calls?",
    answer: "Yes. Just say so, and June will not call you again. You can still reach your team by email.",
  },
  {
    topic: "staff_tone",
    audience: "staff",
    question: "How should the AI write to clients?",
    answer:
      "Warm, short and plain. One subject per email. Never a price, a guarantee, a refund, a ranking claim or a new date. When unsure, leave it for the PM.",
  },
];

/** Adds the first drafts that are not there yet. Nothing already there is changed. */
export async function seedKnowledge(db: Db, now = new Date()) {
  let added = 0;
  for (const entry of KNOWLEDGE_SEED) {
    const made = await db
      .insert(knowledgeEntries)
      .values({ ...entry, state: "draft", draftedByAi: true, createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning({ id: knowledgeEntries.id });
    added += made.length;
  }
  return { added, total: KNOWLEDGE_SEED.length };
}
