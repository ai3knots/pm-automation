// Plain explanations of brief questions, for June to give when a client asks what one means.
// The AI may draft them; only an admin's approval makes one something June can say.
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import { briefQuestionHelp, staffUsers } from "../../db/schema";
import { HELP_PROMPT_VERSION, helpDrafts, MEMORY_LIMITS, type QuestionHelpDto } from "../../lib/ai-memory";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { type BriefType, BRIEF_TYPE_LABELS, BRIEF_TYPES } from "../../lib/intake";
import type { StaffDto } from "../../lib/domain";
import { isAdmin } from "../../lib/roles";
import { screenText } from "../../lib/screen";
import { AppError } from "../errors";
import { type AiConfig, type AiProvider, askStructured } from "../ai/provider";
import { parse } from "../validation";

/** Questions a voice agent may ask. Written-only ones are never spoken, so need no explanation. */
const askable = (type: BriefType) => BRIEF_FIELDS[type].filter((f) => !f.writtenOnly);

/** Approved explanations by "briefType.field". Drafts are not here. */
export async function approvedHelp(db: Db) {
  const rows = await db
    .select({ type: briefQuestionHelp.briefType, field: briefQuestionHelp.field, text: briefQuestionHelp.text })
    .from(briefQuestionHelp)
    .where(eq(briefQuestionHelp.status, "approved"));
  return new Map(rows.map((r) => [`${r.type}.${r.field}`, r.text]));
}

/** Every question a call may ask, with its explanation if there is one. */
export async function listQuestionHelp(db: Db): Promise<QuestionHelpDto[]> {
  const rows = await db
    .select({ h: briefQuestionHelp, by: staffUsers.name })
    .from(briefQuestionHelp)
    .leftJoin(staffUsers, eq(briefQuestionHelp.approvedById, staffUsers.id));
  const found = new Map(rows.map((r) => [`${r.h.briefType}.${r.h.field}`, r]));
  return BRIEF_TYPES.flatMap((type) =>
    askable(type).map((f) => {
      const row = found.get(`${type}.${f.key}`);
      return {
        briefType: type,
        brief: BRIEF_TYPE_LABELS[type],
        field: f.key,
        question: f.label,
        text: row?.h.text ?? null,
        status: row?.h.status ?? ("none" as const),
        approvedBy: row?.by ?? null,
      };
    }),
  );
}

const save = z.strictObject({
  briefType: z.enum(BRIEF_TYPES),
  field: z.string().min(1).max(80),
  text: z.string().trim().min(1).max(MEMORY_LIMITS.helpChars),
  approve: z.boolean(),
});

/** Why this wording may not be said to a client, or null. */
function wordingProblem(text: string) {
  if (screenText(text).length > 0) return "That reads like private details";
  if (/https?:\/\/|www\.|[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) return "Leave out links and addresses";
  if (/[$€£]|\b(refund|guarantee|bestsell\w*|discount|free of charge)\b/i.test(text)) {
    return "An explanation must not mention prices, refunds or guarantees";
  }
  return null;
}

/** An admin writes or edits an explanation, and says whether June may use it. */
export async function saveQuestionHelp(db: Db, actor: StaffDto, input: unknown, now = new Date()) {
  if (!isAdmin(actor.role)) throw new AppError(403, "Only an admin can approve what June says about a question");
  const { briefType, field, text, approve } = parse(save, input);
  if (!askable(briefType).some((f) => f.key === field)) throw new AppError(400, "That question is not asked on calls");
  const problem = wordingProblem(text);
  if (problem) throw new AppError(400, problem);
  const values = approve
    ? { status: "approved" as const, approvedById: actor.id, approvedAt: now }
    : { status: "draft" as const, approvedById: null, approvedAt: null };
  await db
    .insert(briefQuestionHelp)
    .values({ briefType, field, text, draftedByAi: false, ...values })
    .onConflictDoUpdate({
      target: [briefQuestionHelp.briefType, briefQuestionHelp.field],
      set: { text, ...values, updatedAt: now },
    });
}

export const HELP_PROMPT = `You write short, plain explanations of the questions on a publishing company's book forms. A phone agent named June reads an explanation aloud when an author asks what a question means.

For each question you are given, write one or two spoken-style sentences (under 300 characters) saying what the question is asking for and why a publishing team needs it.

Rules:
- Explain the question only. Never say what the author should choose or answer, and never recommend an option.
- No prices, discounts, refunds, guarantees, deadlines or promises. No links or addresses.
- Do not mention the company's staff, other clients or how long anything takes.
- Plain words an author with no publishing background understands. No jargon without saying what it means.
- Return one explanation for each question, using the field name exactly as given.`;

/** Drafts an explanation for every question that has none. Drafts wait for an admin; nothing is overwritten. */
export async function draftHelp(db: Db, provider: AiProvider, config: AiConfig, now = new Date()) {
  const have = new Set((await db.select({ t: briefQuestionHelp.briefType, f: briefQuestionHelp.field }).from(briefQuestionHelp)).map((r) => `${r.t}.${r.f}`));
  let made = 0;
  let skipped = 0;
  for (const type of BRIEF_TYPES) {
    const missing = askable(type).filter((f) => !have.has(`${type}.${f.key}`));
    if (missing.length === 0) continue;
    const answered = await askStructured(provider, {
      model: config.analysisModel,
      system: HELP_PROMPT,
      input: [
        `Form: ${BRIEF_TYPE_LABELS[type]}`,
        JSON.stringify(
          missing.map((f) => ({ field: f.key, question: f.label, answer: f.kind, ...(f.options ? { options: f.options.map((o) => o.label) } : {}) })),
        ),
      ].join("\n"),
      schema: helpDrafts,
    });
    for (const { field, explanation } of answered.data.explanations) {
      if (!missing.some((f) => f.key === field) || wordingProblem(explanation)) {
        skipped += 1;
        continue;
      }
      await db
        .insert(briefQuestionHelp)
        .values({ briefType: type, field, text: explanation.trim(), status: "draft", draftedByAi: true, createdAt: now })
        .onConflictDoNothing();
      made += 1;
    }
  }
  return { made, skipped, promptVersion: HELP_PROMPT_VERSION };
}

/** An admin approves every draft as it stands. Each still has to pass the wording rules. */
export async function approveAllHelpDrafts(db: Db, actor: StaffDto, now = new Date()) {
  if (!isAdmin(actor.role)) throw new AppError(403, "Only an admin can approve what June says about a question");
  const drafts = await db.select().from(briefQuestionHelp).where(eq(briefQuestionHelp.status, "draft"));
  let approved = 0;
  let left = 0;
  for (const d of drafts) {
    if (wordingProblem(d.text)) {
      left += 1;
      continue;
    }
    await db
      .update(briefQuestionHelp)
      .set({ status: "approved", approvedById: actor.id, approvedAt: now, updatedAt: now })
      .where(eq(briefQuestionHelp.id, d.id));
    approved += 1;
  }
  return { approved, left };
}
