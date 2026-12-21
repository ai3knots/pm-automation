// A brief form came back. The work it unlocks has no dates yet, and the client was told on the
// welcome call that the PM confirms dates within a day. So the PM is handed a card for it, due the
// next business day, and the account manager is reminded if that day passes (see reminders.ts).
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { projects, tasks } from "../db/schema";
import { dateIn } from "../lib/dates";
import { FORM_CARD_TYPES, FORM_WORK_NAMES } from "../lib/handoff";
import type { BriefType } from "../lib/intake";
import { addBusinessDays } from "../lib/reminders";
import { CLOSED_STAGES } from "../lib/task-board";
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

/**
 * Raises the "confirm dates" card for the PM when a form first comes back. Safe to call twice: the
 * same card is never made again. Returns the card's id, or null if nothing needed dating.
 */
export async function onFormReceived(db: Db, projectId: string, type: BriefType, now = new Date()) {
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
