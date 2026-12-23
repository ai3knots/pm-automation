// A brief form came back. The work it unlocks has no dates yet, and the client was told on the
// welcome call that the PM confirms dates within a day. The AI drafts a roadmap for that; where it
// may not, the PM is handed a card, due the next business day. Either way the account manager is
// reminded if that day passes (see reminders.ts). Once no form is out, chasing them stops.
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { agentProposals, briefs, projects, reminders, tasks, timelineEntries } from "../db/schema";
import { dateIn } from "../lib/dates";
import { FORM_CARD_TYPES, FORM_WORK_NAMES } from "../lib/handoff";
import { BRIEF_TYPES, type BriefType } from "../lib/intake";
import { addBusinessDays } from "../lib/reminders";
import { CLOSED_STAGES } from "../lib/task-board";
import { autonomyFor } from "./ai/autopilot";
import { addSystemCard } from "./system-cards";
import { businessTimeZone } from "./time-zone";

/** Client work that is open, undated and waiting on this form. */
export async function undatedWorkFor(db: Db, projectId: string, type: BriefType) {
  return db
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        inArray(tasks.clientType, FORM_CARD_TYPES[type] as never[]),
        isNull(tasks.dueDate),
        isNull(tasks.archivedAt),
        notInArray(tasks.stage, [...CLOSED_STAGES]),
      ),
    );
}

export const confirmDatesTitle = (type: BriefType, bookTitle: string) =>
  `Confirm dates for the ${FORM_WORK_NAMES[type]} work: ${bookTitle}`;

/** The "confirm dates" cards whose work all has dates now. */
export async function settledDateCards(db: Db, projectId: string, bookTitle: string) {
  const titles: string[] = [];
  for (const type of BRIEF_TYPES) {
    if ((await undatedWorkFor(db, projectId, type)).length === 0) titles.push(confirmDatesTitle(type, bookTitle));
  }
  return titles;
}

/** Closes the "forms not returned" cards, and withdraws their unsent emails, once no form is out. */
export async function stopChasingForms(db: Db, projectId: string, now = new Date()) {
  const [out] = await db
    .select({ type: briefs.type })
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), eq(briefs.status, "sent")))
    .limit(1);
  if (out) return 0;
  const chasing = await db
    .select({ cardId: reminders.cardId, proposalId: reminders.proposalId })
    .from(reminders)
    .where(and(eq(reminders.projectId, projectId), inArray(reminders.kind, ["forms_unreturned", "forms_call"])));
  const ids = (list: (string | null)[]) => list.filter((id): id is string => id !== null);
  const emails = ids(chasing.map((c) => c.proposalId));
  if (emails.length > 0) {
    await db
      .update(agentProposals)
      .set({ status: "expired", decidedAt: now, updatedAt: now })
      .where(and(inArray(agentProposals.id, emails), eq(agentProposals.status, "pending")));
  }
  const cards = ids(chasing.map((c) => c.cardId));
  if (cards.length === 0) return 0;
  const closed = await db
    .update(tasks)
    .set({ stage: "completed", updatedAt: now })
    .where(and(inArray(tasks.id, cards), isNull(tasks.archivedAt), notInArray(tasks.stage, [...CLOSED_STAGES])))
    .returning({ id: tasks.id, title: tasks.title });
  if (closed.length > 0) {
    await db.insert(timelineEntries).values(
      closed.map((card) => ({
        projectId,
        taskId: card.id,
        occurredAt: now,
        recordedByType: "system" as const,
        kind: "record_change" as const,
        summary: `Card completed by the CRM: "${card.title}". No form is outstanding`,
      })),
    );
  }
  return closed.length;
}

/**
 * Raises the "confirm dates" card for the PM when a form first comes back, unless the AI drafts the
 * roadmap. Safe to call twice: the same card is never made again. Returns the card's id, or null.
 */
export async function onFormReceived(db: Db, projectId: string, type: BriefType, now = new Date()) {
  if ((await autonomyFor(db, "card_changes", projectId)).mode !== "off") return null;
  const work = await undatedWorkFor(db, projectId, type);
  if (work.length === 0) return null;
  const [project] = await db
    .select({ bookTitle: projects.bookTitle, pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const ownerId = project?.pmId ?? project?.amId;
  if (!project || !ownerId) return null;
  const title = confirmDatesTitle(type, project.bookTitle);
  const [already] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.title, title), isNull(tasks.archivedAt)))
    .limit(1);
  if (already) return null;

  const today = dateIn(businessTimeZone(), now);
  return addSystemCard(
    db,
    {
      projectId,
      title,
      description: [
        `The ${FORM_WORK_NAMES[type]} form has come back. The client was told on the welcome call that you confirm dates within a day of it.`,
        `Date these cards: ${work.map((w) => w.title).join(", ")}.`,
      ].join("\n"),
      ownerId,
      memberIds: project.amId && project.amId !== ownerId ? [project.amId] : [],
      priority: "high",
      dueDate: addBusinessDays(today, 1),
    },
    now,
  );
}

/** Whether a brief moved from not back to back with us, so that the card is raised once. */
export const cameBack = (before: string | undefined, after: string) =>
  (before === undefined || before === "not_sent" || before === "sent") &&
  (after === "submitted" || after === "needs_information" || after === "accepted");
