// When each piece of client work could run. The order and the usual times are the company's
// own and are worked out here, never guessed by the AI. Pure, so it can be tested on its own.
import { CARD_BRIEF } from "./card-brief";
import { formatDate } from "./dates";
import type { ClientWorkType } from "./domain";
import { BRIEF_TYPE_LABELS, type BriefType, type ManuscriptStatus } from "./intake";
import { addBusinessDays, businessDaysSince } from "./reminders";
import type { TaskStage } from "./task-board";

/** Usual working days for each kind of work, at the long end of the average. A kind left out has no usual time. */
export const ROADMAP_DAYS: Partial<Record<ClientWorkType, number>> = {
  editorial_review: 5,
  proofreading: 5,
  cover: 5,
  formatting: 5,
  publishing: 5,
};
/** Kept free after the first step for one round of the client's changes. */
export const REVISION_DAYS = 5;
export const MAX_EXTRA_DAYS = 10;

/** What has to end before each kind starts. A kind with nothing here can start straight away. */
const AFTER: Partial<Record<ClientWorkType, ClientWorkType[]>> = {
  editorial_review: ["manuscript"],
  proofreading: ["manuscript"],
  formatting: ["manuscript", "editorial_review", "proofreading", "cover", "illustrations"],
  publishing: ["formatting"],
};
/** Work that cannot begin on an unfinished manuscript. */
const NEEDS_MANUSCRIPT: ClientWorkType[] = ["editorial_review", "proofreading"];
const ORDER: ClientWorkType[] = [
  "manuscript",
  "editorial_review",
  "proofreading",
  "cover",
  "illustrations",
  "other",
  "formatting",
  "publishing",
];

export type RoadmapCard = {
  id: string;
  title: string;
  type: ClientWorkType;
  stage: TaskStage;
  startDate: string | null;
  dueDate: string | null;
};
export type RoadmapItem = { taskId: string; work: string; startDate: string; dueDate: string; why: string };
export type Roadmap = {
  items: RoadmapItem[];
  /** Work that cannot be dated yet, and what it needs. */
  waiting: { work: string; why: string }[];
  /** How the end compares with the client's date. */
  fit: string;
  late: boolean;
};

const DONE: readonly TaskStage[] = ["completed", "published"];

export function planRoadmap(input: {
  today: string;
  cards: RoadmapCard[];
  /** Forms the book needs that are not back yet. */
  formsOut: BriefType[];
  manuscript: ManuscriptStatus | null;
  targetDate: string | null;
  extra?: Map<string, { days: number; reason: string }>;
}): Roadmap {
  const { today, formsOut, manuscript, targetDate, extra } = input;
  const cards = input.cards
    .filter((c) => c.stage !== "cancelled")
    .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  const items: RoadmapItem[] = [];
  const waiting: Roadmap["waiting"] = [];
  const ends = new Map<string, string | null>();

  for (const card of cards) {
    if (DONE.includes(card.stage)) continue;
    if (card.dueDate) {
      ends.set(card.id, card.stage === "on_hold" ? null : card.dueDate);
      continue;
    }
    ends.set(card.id, null);
    const wait = (why: string) => waiting.push({ work: card.title, why });
    const days = ROADMAP_DAYS[card.type];
    const form = CARD_BRIEF[card.type]?.brief;
    const before = cards.filter((c) => AFTER[card.type]?.includes(c.type) && !DONE.includes(c.stage));
    const undated = before.filter((c) => !ends.get(c.id));

    if (card.stage === "on_hold") wait("On hold");
    else if (!days) wait("No usual time is set for this kind of work, so the PM dates it");
    else if (form && formsOut.includes(form)) wait(`Waits for the ${BRIEF_TYPE_LABELS[form]} form`);
    else if (undated.length > 0) wait(`Starts after ${undated.map((c) => c.title).join(", ")}, which ${undated.length === 1 ? "has" : "have"} no date yet`);
    else if (
      NEEDS_MANUSCRIPT.includes(card.type) &&
      (manuscript === "not_yet_written" || manuscript === "partial_draft") &&
      !cards.some((c) => c.type === "manuscript")
    ) {
      wait("The manuscript is not finished");
    } else {
      const last = before.map((c) => ends.get(c.id)!).sort().at(-1);
      // Client changes come back on what was shown to them, not on the manuscript or the files.
      const revised = before.some((c) => c.type !== "manuscript" && c.type !== "formatting");
      const from = last && last > today ? last : today;
      const startDate = addBusinessDays(from, 1 + (revised ? REVISION_DAYS : 0));
      const more = extra?.get(card.id);
      const dueDate = addBusinessDays(startDate, days + (more?.days ?? 0) - 1);
      ends.set(card.id, dueDate);
      items.push({
        taskId: card.id,
        work: card.title,
        startDate,
        dueDate,
        why: [
          `Usual time, ${days} working days`,
          ...(more ? [`${more.days} more: ${more.reason}`] : []),
          ...(revised ? [`starts after ${REVISION_DAYS} working days kept for the client's changes`] : []),
        ].join("; "),
      });
    }
  }

  const end = [...ends.values()].filter((d): d is string => d !== null).sort().at(-1) ?? null;
  const late = !!end && !!targetDate && end > targetDate;
  let fit: string;
  if (!targetDate) fit = "The client gave no date to aim for.";
  else if (late) {
    fit = `This runs to ${formatDate(end)}, ${businessDaysSince(targetDate, end)} working days past the client's date of ${formatDate(targetDate)}.`;
  } else if (waiting.length > 0 || !end) {
    fit = `The client hopes for ${formatDate(targetDate)}. Whether it fits is only known once everything has a date.`;
  } else {
    fit = `This ends ${formatDate(end)}, ${businessDaysSince(end, targetDate)} working days before the client's date of ${formatDate(targetDate)}.`;
  }
  return { items, waiting, fit, late };
}

/** A roadmap as a person reads it before deciding. */
export function roadmapText({ items, waiting, fit }: Pick<Roadmap, "items" | "waiting" | "fit">) {
  return [
    ...items.map((i) => `${i.work}: ${formatDate(i.startDate)} to ${formatDate(i.dueDate)}\n   ${i.why}`),
    ...(waiting.length > 0 ? ["", "Not dated yet:", ...waiting.map((w) => `${w.work}: ${w.why}`)] : []),
    "",
    fit,
  ].join("\n");
}

