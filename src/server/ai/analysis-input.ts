// What the AI is shown about a book, and nothing else. It is built field by field, like
// what a voice agent gets: the client's contact details, prices, health notes, vault
// answers, and the catalog's staff-only cautions are never named here, so they never
// leave the building. Any text that reads like a password, a card or ID number, a date
// of birth or a home address is replaced by "[withheld]" before it is sent.
import { createHash } from "node:crypto";

import { and, asc, eq, isNotNull, isNull, notInArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { briefs, handoffs, tasks } from "../../db/schema";
import { BRIEF_FIELDS, isAnswered } from "../../lib/brief-fields";
import { PLAN_CATALOG } from "../../lib/catalog";
import { dateIn } from "../../lib/dates";
import { CLIENT_WORK_TYPE_LABELS } from "../../lib/domain";
import { REVISION_TERMS_LABELS } from "../../lib/handoff";
import {
  BOOK_FORMAT_LABELS,
  BRIEF_TYPE_LABELS,
  MANUSCRIPT_STATUS_LABELS,
  PUBLISHING_PLATFORM_LABELS,
} from "../../lib/intake";
import { sensitiveIn } from "../../lib/screen";
import { TASK_STAGE_LABELS } from "../../lib/task-board";
import { listPlans } from "../plans";
import { getProject } from "../projects";
import { businessTimeZone } from "../time-zone";

export const WITHHELD = "[withheld]";
const MAX_TEXT = 1500;
const MAX_ITEMS = 40;

export type AnalysisInput = {
  today: string;
  book: { title: string; genre: string | null; clientGoalDate: string | null; goalReason: string | null };
  plans: {
    name: string;
    formats: string[];
    platforms: string[];
    platformCount: number | null;
    inclusions: string[];
  }[];
  handoff: {
    manuscriptStatus: string | null;
    wordCount: number | null;
    manuscriptNotes: string | null;
    clientExpectations: string | null;
    promises: string[];
    futureRequirements: string[];
    /** What sales promised, and on what terms. Never the risk answers: those stay with the team. */
    deliverables: string[];
    revisionTerms: string | null;
    extrasGiven: string | null;
    goalDate: string | null;
    dateIsFixed: boolean;
    specialRequests: string[];
    /** When and how the client asked to be reached. Calls are already placed inside these. */
    contactDays: string[];
    contactHours: string | null;
    language: string | null;
  } | null;
  briefs: {
    briefType: string;
    brief: string;
    status: string;
    answers: { question: string; answer: string }[];
    /** Required questions with no answer yet. */
    unanswered: string[];
  }[];
  /** Client work the plans started, so none of it is suggested again. */
  clientWork: { id: string; title: string; type: string; stage: string }[];
  /** Cards the team already has open, for the same reason. */
  openCards: string[];
};

/** Counts text held back, so staff can see the AI was not given everything. */
export type Withheld = { where: string }[];

/**
 * Screens text before the AI sees it: anything that reads like a password, an ID or card
 * number, a date of birth or an address becomes "[withheld]", and what was held back is noted.
 */
export function makeCleaner(withheld: Withheld) {
  const clean = (where: string, value: string | null | undefined, max = MAX_TEXT) => {
    const text = value?.trim();
    if (!text) return null;
    if (sensitiveIn(text).length > 0) {
      withheld.push({ where });
      return WITHHELD;
    }
    return text.slice(0, max);
  };
  const cleanList = (where: string, list: readonly string[] | null | undefined) =>
    (list ?? []).slice(0, MAX_ITEMS).flatMap((item) => clean(where, item) ?? []);
  return { clean, cleanList };
}

/** The facts a handoff analysis is about, screened. `withheld` lists what was held back. */
export async function buildAnalysisInput(db: Db, projectId: string, now = new Date()) {
  const project = await getProject(db, projectId);
  const withheld: Withheld = [];
  const { clean, cleanList } = makeCleaner(withheld);

  const today = dateIn(businessTimeZone(), now);

  const plans = (await listPlans(db, project.id))
    .filter((p) => p.status !== "cancelled")
    .map((p) => ({
      name: p.name,
      formats: (p.planCode ? PLAN_CATALOG[p.planCode].formats : []).map((f) => BOOK_FORMAT_LABELS[f]),
      platforms: (p.platforms ?? []).map((platform) => PUBLISHING_PLATFORM_LABELS[platform]),
      platformCount: p.platformCount,
      inclusions: cleanList(`What ${p.name} includes`, p.inclusions),
    }));

  const [handoff] = await db.select().from(handoffs).where(eq(handoffs.projectId, project.id));

  const found = await db
    .select()
    .from(briefs)
    .where(eq(briefs.projectId, project.id))
    .orderBy(asc(briefs.type));
  const briefInput: AnalysisInput["briefs"] = [];
  for (const brief of found) {
    const answers = brief.answers ?? {};
    const fields = BRIEF_FIELDS[brief.type];
    const given = fields.flatMap((field) => {
      const answer = answers[field.key];
      if (answer === undefined || answer === null || answer === "") return [];
      const options = field.options;
      const show = (item: unknown) =>
        typeof item === "boolean"
          ? item
            ? "Yes"
            : "No"
          : (options?.find((o) => o.value === item)?.label ?? String(item));
      const value = Array.isArray(answer) ? answer.map(show).join(", ") : show(answer);
      const text = clean(`${BRIEF_TYPE_LABELS[brief.type]}: ${field.label}`, value);
      return text ? [{ question: field.label, answer: text }] : [];
    });
    // Nothing to read, and nothing asked of the client yet: leave it out.
    if (given.length === 0 && (brief.status === "not_sent" || brief.status === "not_needed")) continue;
    briefInput.push({
      briefType: brief.type,
      brief: BRIEF_TYPE_LABELS[brief.type],
      status: brief.status.replaceAll("_", " "),
      answers: given,
      unanswered:
        brief.status === "not_sent" || brief.status === "not_needed"
          ? []
          : fields.filter((f) => f.required && !isAnswered(f, answers[f.key])).map((f) => f.label),
    });
  }

  const open = and(
    eq(tasks.projectId, project.id),
    notInArray(tasks.stage, ["completed", "cancelled"]),
  );
  const clientWork = (
    await db
      .select({ id: tasks.id, title: tasks.title, type: tasks.clientType, stage: tasks.stage })
      .from(tasks)
      .where(and(open, isNotNull(tasks.clientType)))
      .orderBy(asc(tasks.createdAt))
  ).map((t) => ({
    id: t.id,
    title: t.title,
    type: CLIENT_WORK_TYPE_LABELS[t.type!],
    stage: TASK_STAGE_LABELS[t.stage],
  }));
  const openCards = (
    await db
      .select({ title: tasks.title })
      .from(tasks)
      .where(and(open, isNull(tasks.clientType)))
      .orderBy(asc(tasks.createdAt))
      .limit(MAX_ITEMS)
  ).flatMap((t) => clean("An internal card title", t.title, 200) ?? []);

  const input: AnalysisInput = {
    today,
    book: {
      title: project.bookTitle,
      genre: clean("Genre", project.genre, 200),
      clientGoalDate: project.clientTargetDate,
      goalReason: clean("Reason for the goal date", project.clientTargetReason),
    },
    plans,
    handoff: handoff
      ? {
          manuscriptStatus: handoff.manuscriptStatus
            ? MANUSCRIPT_STATUS_LABELS[handoff.manuscriptStatus]
            : null,
          wordCount: handoff.manuscriptWordCount,
          manuscriptNotes: clean("Manuscript notes", handoff.manuscriptNotes),
          clientExpectations: clean("What the client expects", handoff.clientExpectations),
          promises: cleanList("A promise from the sale", handoff.promises),
          futureRequirements: cleanList("A future requirement", handoff.futureRequirements),
          deliverables: cleanList("A promised deliverable", handoff.deliverablesPromised),
          revisionTerms: handoff.revisionTerms
            ? REVISION_TERMS_LABELS[handoff.revisionTerms as keyof typeof REVISION_TERMS_LABELS] ?? null
            : null,
          extrasGiven: clean("Free items or discounts", handoff.extrasGiven),
          goalDate: handoff.targetDate,
          dateIsFixed: handoff.dateFlexibility === "fixed",
          specialRequests: cleanList("A special request", handoff.specialRequests),
          contactDays: handoff.contactDays ?? [],
          contactHours: clean("Best contact hours", handoff.contactHours),
          language: clean("Language", handoff.language),
        }
      : null,
    briefs: briefInput,
    clientWork,
    openCards,
  };
  return { input, withheld };
}

/**
 * Identifies the facts a reading was about. Today's date and the cards already open are
 * left out, so moving a card or a new day does not make it read the same book again.
 */
export function inputHash(input: AnalysisInput) {
  const facts = {
    book: input.book,
    plans: input.plans,
    handoff: input.handoff,
    briefs: input.briefs,
    clientWork: input.clientWork.map((w) => ({ title: w.title, type: w.type })),
  };
  return createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 32);
}

/** Whether there is anything beyond the plan to read. */
export const hasSomethingToRead = (input: AnalysisInput) =>
  !!input.handoff || input.briefs.some((b) => b.answers.length > 0);
