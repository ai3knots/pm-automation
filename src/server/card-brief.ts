// Puts what the client said in their brief onto the client work cards that depend on it.
// The exact answers go in at once and without the AI; the AI's reading (what matters most,
// what changed) is written by the worker afterwards, in src/server/ai/card-briefs.ts.
import { createHash } from "node:crypto";

import { and, eq, inArray, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { briefs, tasks } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { buildBriefBlock, briefRows, CARD_BRIEF, rowsRecord, withBriefBlock } from "../lib/card-brief";
import { plainText, textComment, type DescriptionDoc } from "../lib/comment-doc";
import { dateIn } from "../lib/dates";
import { BRIEF_TYPE_LABELS, type BriefType } from "../lib/intake";
import { canEditCard } from "../lib/task-board";
import { AppError } from "./errors";
import { businessTimeZone } from "./time-zone";
import { parseId } from "./validation";

const OPEN = ["onboarded", "todo", "in_progress", "revisions", "waiting", "ready", "review", "on_hold"] as const;

export const hashRows = (rows: { key: string; value: string }[]) =>
  createHash("sha256").update(JSON.stringify(rows.map((r) => [r.key, r.value]))).digest("hex").slice(0, 32);

/** The client work types that draw on this brief. */
export const cardTypesFor = (brief: BriefType) =>
  Object.entries(CARD_BRIEF)
    .filter(([, slice]) => slice.brief === brief)
    .map(([type]) => type);

type Card = typeof tasks.$inferSelect;

const docOf = (card: Card): DescriptionDoc | null =>
  card.descriptionDoc ?? (card.description ? textComment([{ type: "text", text: card.description }]) : null);

/**
 * Writes the brief's answers into one card's description, replacing only its own block.
 * Returns whether anything changed. `force` rewrites even when the answers are the same.
 */
export async function syncCardBrief(db: Db, card: Card, answers: Record<string, unknown> | null, now = new Date(), force = false) {
  if (!card.clientType || card.archivedAt || !(OPEN as readonly string[]).includes(card.stage)) return false;
  const slice = CARD_BRIEF[card.clientType];
  if (!slice) return false;
  const rows = briefRows(card.clientType, answers);
  if (rows.length === 0) return false;
  const hash = hashRows(rows);
  if (!force && hash === card.briefHash) return false;
  // The reading is only shown while it is of these very answers.
  const summary = card.briefSummaryHash === hash ? card.briefSummary : null;
  const doc = withBriefBlock(
    docOf(card),
    buildBriefBlock({
      formLabel: BRIEF_TYPE_LABELS[slice.brief],
      rows,
      summary: summary?.summary,
      openQuestions: summary?.open,
      updatedOn: dateIn(businessTimeZone(), now),
    }),
  );
  await db
    .update(tasks)
    .set({ description: plainText(doc) || null, descriptionDoc: doc, briefHash: hash, briefSyncedAt: now, updatedAt: now })
    .where(eq(tasks.id, card.id));
  return true;
}

/** After a brief's answers change: refreshes every open card that draws on it. The others with something still to ask are read again. */
export async function syncCardBriefs(db: Db, projectId: string, brief: BriefType, now = new Date()) {
  const [row] = await db
    .select({ answers: briefs.answers })
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), eq(briefs.type, brief)));
  if (!row?.answers) return 0;
  const cards = await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        isNull(tasks.archivedAt),
        inArray(tasks.stage, [...OPEN]),
        inArray(tasks.clientType, Object.keys(CARD_BRIEF) as never[]),
      ),
    );
  const drawing = cardTypesFor(brief);
  let changed = 0;
  for (const card of cards) {
    if (drawing.includes(card.clientType!)) {
      if (await syncCardBrief(db, card, row.answers, now)) changed += 1;
    } else if (card.briefSummary?.open.length) {
      await db.update(tasks).set({ briefSummaryHash: null }).where(eq(tasks.id, card.id));
    }
  }
  return changed;
}

/** For a card that has just been made: gives it the brief that is already in. */
export async function syncNewCardBrief(db: Db, cardId: string, now = new Date()) {
  const [card] = await db.select().from(tasks).where(eq(tasks.id, cardId));
  const slice = card?.clientType ? CARD_BRIEF[card.clientType] : undefined;
  if (!card || !slice) return false;
  const [row] = await db
    .select({ answers: briefs.answers })
    .from(briefs)
    .where(and(eq(briefs.projectId, card.projectId), eq(briefs.type, slice.brief)));
  return row?.answers ? syncCardBrief(db, card, row.answers, now) : false;
}
export { rowsRecord };

/** The "Refresh from brief" button: writes the brief's answers into this card again, whoever last changed the description. */
export async function refreshCardBrief(db: Db, actor: StaffDto, id: string) {
  const [card] = await db.select().from(tasks).where(eq(tasks.id, parseId(id)));
  const slice = card?.clientType ? CARD_BRIEF[card.clientType] : undefined;
  if (!card || !slice) throw new AppError(404, "That card does not draw on a brief");
  if (!canEditCard(actor, { ownerId: card.assigneeId })) throw new AppError(403, "Only the card's owner or the account team can do this");
  const [row] = await db
    .select({ answers: briefs.answers })
    .from(briefs)
    .where(and(eq(briefs.projectId, card.projectId), eq(briefs.type, slice.brief)));
  if (!row?.answers || briefRows(card.clientType, row.answers).length === 0) {
    throw new AppError(409, "The client has not answered the questions for this work yet");
  }
  await syncCardBrief(db, card, row.answers, new Date(), true);
}
