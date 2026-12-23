// What is still unanswered on a project's briefs, and how a spoken answer is read.
import { and, asc, eq, inArray, notInArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentProposals, briefs } from "../../db/schema";
import type { AnswerValue, MissingQuestion } from "../../lib/agent";
import { BRIEF_FIELDS, type BriefField, isAnswered } from "../../lib/brief-fields";
import { BRIEF_TYPE_LABELS } from "../../lib/intake";
import { approvedHelp } from "./help";

/** Enough for one stretch of conversation. The agent asks again for more. */
export const QUESTIONS_AT_ONCE = 12;

const ANSWER_KINDS: Record<BriefField["kind"], MissingQuestion["answer"]> = {
  text: "text",
  long: "text",
  email: "text",
  number: "number",
  yesno: "yes or no",
  choice: "one of the options",
  choices: "any of the options",
  lines: "list",
};

/** Required questions first. Answers already given are never handed to the agent. */
export async function missingQuestions(db: Db, projectId: string) {
  const open = await db
    .select({ type: briefs.type, answers: briefs.answers })
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), notInArray(briefs.status, ["accepted", "not_needed"])))
    .orderBy(asc(briefs.type));
  const waiting = await db
    .select({ payload: agentProposals.payload })
    .from(agentProposals)
    .where(and(eq(agentProposals.projectId, projectId), eq(agentProposals.status, "pending")));
  const suggested = new Set(
    waiting.flatMap(({ payload }) =>
      payload.kind === "brief_answer" ? `${payload.briefType}.${payload.field}` : [],
    ),
  );
  const help = await approvedHelp(db);
  const all: MissingQuestion[] = open.flatMap(({ type, answers }) =>
    BRIEF_FIELDS[type]
      .filter(
        (f) => !f.writtenOnly && !isAnswered(f, answers?.[f.key]) && !suggested.has(`${type}.${f.key}`),
      )
      .map((f) => ({
        briefType: type,
        brief: BRIEF_TYPE_LABELS[type],
        field: f.key,
        question: f.label,
        answer: ANSWER_KINDS[f.kind],
        ...(f.options ? { options: f.options.map((o) => o.label) } : {}),
        required: f.required ?? false,
        // Only words a person approved. Without them June passes the question on.
        ...(help.has(`${type}.${f.key}`) ? { explanation: help.get(`${type}.${f.key}`) } : {}),
      })),
  );
  const ordered = [...all.filter((q) => q.required), ...all.filter((q) => !q.required)];
  return { questions: ordered.slice(0, QUESTIONS_AT_ONCE), remaining: ordered.length };
}

/**
 * Whether a brief call is worth making: a form is still out or the team asked for more, or an
 * answer the team needs is missing. Optional questions the client left blank are no reason to ring them.
 */
export async function briefCallNeeded(db: Db, projectId: string) {
  const { questions, remaining } = await missingQuestions(db, projectId);
  if (remaining === 0) return false;
  // Required questions come first.
  if (questions[0].required) return true;
  const [out] = await db
    .select({ id: briefs.id })
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), inArray(briefs.status, ["not_sent", "sent", "needs_information"])))
    .limit(1);
  return !!out;
}

/**
 * A voice platform sends every answer as text. Turns it into what the question
 * holds; anything it cannot read is passed on to be refused.
 */
export function asAnswer(field: BriefField, value: AnswerValue): AnswerValue {
  if (typeof value !== "string") return value;
  const text = value.trim();
  const option = (said: string) =>
    field.options?.find((o) => [o.value, o.label].some((v) => v.toLowerCase() === said.toLowerCase()))
      ?.value ?? said;
  const items = () =>
    text
      .split(/[;\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  switch (field.kind) {
    case "number":
      return /^\d[\d,]*$/.test(text) ? Number(text.replaceAll(",", "")) : text;
    case "yesno":
      return /^(yes|true)$/i.test(text) ? true : /^(no|false)$/i.test(text) ? false : text;
    case "choice":
      return option(text);
    case "choices":
      return items().map(option);
    case "lines":
      return items();
    default:
      return text;
  }
}
