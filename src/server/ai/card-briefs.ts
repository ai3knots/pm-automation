// Reads what a client said in their brief for each client work card, writes the points that
// matter into the card's description, and when the brief changes later leaves a comment
// saying what changed. The exact answers are put on the card without the AI (see
// ../card-brief.ts); this adds the reading. It runs under the "card changes" autopilot kind.
import { and, asc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import { briefs, tasks } from "../../db/schema";
import { briefRows, buildBriefBlock, CARD_BRIEF, diffRows, formRows, rowsRecord, withBriefBlock } from "../../lib/card-brief";
import { CLIENT_WORK_TYPE_LABELS } from "../../lib/domain";
import { plainText, textComment, type DescriptionDoc } from "../../lib/comment-doc";
import { dateIn } from "../../lib/dates";
import { BRIEF_TYPE_LABELS } from "../../lib/intake";
import { screenText } from "../../lib/screen";
import { hashRows, syncCardBrief } from "../card-brief";
import { businessTimeZone } from "../time-zone";
import { commentAiCard } from "./actions";
import { autonomyFor, isHandsOff, logAiAction } from "./autopilot";
import { gateCard } from "./policy";
import { type AiConfig, type AiProvider, askStructured } from "./provider";

type Env = Record<string, string | undefined>;
type Card = typeof tasks.$inferSelect;

const OPEN = ["onboarded", "todo", "in_progress", "revisions", "waiting", "ready", "review", "on_hold"] as const;
const STARTED = new Set(["in_progress", "revisions", "waiting", "ready", "review", "on_hold"]);
const RETRY_AFTER_MS = 60 * 60 * 1000;

export const CARD_BRIEF_PROMPT = `You prepare one piece of client work for the person who will do it, at a company that publishes and ghostwrites e-books. You are given the answers the client gave in their brief form for this work, everything else they said in their forms, and, when they changed their answers, what changed.

Write:
- "summary": 3 to 6 short lines naming what matters most for doing this work well: what the client wants, their strongest preferences, what to avoid, and anything unusual. Each line must come from an answer you were given. Do not invent preferences, quote prices or promise results.
- "open": up to 3 things only the client can tell us and this work cannot be done well without. Read all their answers first, the other forms too: never ask what any of them already says, even in passing. Never ask about our own dates, progress or how we do the work. Usually empty.
- "changeNote": only when you were told what changed: one plain sentence on what the change means for the work (for example "The cover concept now leans darker, so earlier sketches may need another pass"). Empty otherwise.

Plain words, no jargon, no markdown. Never repeat a password, a date of birth or a home address. Write only about this card's work: the other answers are there so that you do not ask for them again.`;

const result = z.strictObject({
  summary: z.array(z.string().min(5).max(220)).max(6),
  open: z.array(z.string().min(5).max(200)).max(3),
  changeNote: z.string().max(300),
});

const failedAt = new Map<string, number>();

const docOf = (card: Card): DescriptionDoc | null =>
  card.descriptionDoc ?? (card.description ? textComment([{ type: "text", text: card.description }]) : null);

const clipText = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
const clean = (lines: string[]) => lines.map((l) => l.trim()).filter((l) => l && screenText(l).length === 0);

/** What changed, as a short list a person can read at a glance. */
function changeLines(diff: ReturnType<typeof diffRows>, labels: Map<string, string>) {
  const lines: string[] = [];
  for (const c of diff.changed) lines.push(`${c.label}: "${clipText(c.from, 100)}" is now "${clipText(c.to, 100)}"`);
  for (const a of diff.added) lines.push(`${a.label}: now says "${clipText(a.value, 100)}"`);
  for (const key of diff.removedKeys) lines.push(`${labels.get(key) ?? key}: no longer answered`);
  return lines.slice(0, 8);
}

export type CardBriefOutcome = { cardId: string; status: "written" | "skipped" | "failed"; commented?: boolean };

/** Reads one card's brief. Returns what happened, or "skipped" with nothing written. */
export async function readCardBrief(
  db: Db,
  provider: AiProvider,
  config: AiConfig,
  cardId: string,
  { now = new Date(), env = process.env }: { now?: Date; env?: Env } = {},
): Promise<CardBriefOutcome> {
  const skipped = { cardId, status: "skipped" as const };
  let [card] = await db.select().from(tasks).where(eq(tasks.id, cardId));
  const slice = card?.clientType ? CARD_BRIEF[card.clientType] : undefined;
  if (!card || !slice || card.archivedAt || !(OPEN as readonly string[]).includes(card.stage)) return skipped;

  const autonomy = await autonomyFor(db, "card_changes", card.projectId, env);
  if (autonomy.mode !== "auto" || (await isHandsOff(db, card.projectId))) return skipped;

  const forms = await db
    .select({ type: briefs.type, answers: briefs.answers })
    .from(briefs)
    .where(eq(briefs.projectId, card.projectId));
  const brief = forms.find((f) => f.type === slice.brief);
  const rows = briefRows(card.clientType, brief?.answers);
  if (rows.length === 0) return skipped;
  const hash = hashRows(rows);
  if (card.briefSummaryHash === hash) return skipped;
  // The exact answers go on first, so the card is right whatever the AI does next.
  if (card.briefHash !== hash) {
    await syncCardBrief(db, card, brief?.answers ?? null, now);
    [card] = await db.select().from(tasks).where(eq(tasks.id, cardId));
  }

  const backoff = `${card.id}:${hash}`;
  if ((failedAt.get(backoff) ?? 0) > now.getTime() - RETRY_AFTER_MS) return skipped;

  const [project] = await db.query.projects.findMany({ where: (p, { eq: is }) => is(p.id, card.projectId), columns: { bookTitle: true, state: true }, limit: 1 });
  if (!project || project.state !== "active") return skipped;

  const update = card.briefSnapshot !== null;
  const diff = diffRows(card.briefSnapshot, rows);
  const labels = new Map(rows.map((r) => [r.key, r.label]));
  const changes = update ? changeLines(diff, labels) : [];
  // No hash on a card that has a reading: another form came in, and may answer what it still asks.
  const again = card.briefSummary !== null && card.briefSummaryHash === null;
  if (update && changes.length === 0 && card.briefSummary && !again) {
    // The same answers, only worded back differently by a re-save: keep the reading as it is.
    await db.update(tasks).set({ briefSummaryHash: hash, briefSnapshot: rowsRecord(rows) }).where(eq(tasks.id, card.id));
    return skipped;
  }

  const elsewhere = forms.flatMap((f) =>
    formRows(f.type, f.answers ?? {}, f.type === slice.brief ? slice.keys : []).map(
      (r) => `- ${BRIEF_TYPE_LABELS[f.type]}, ${r.label}: ${r.value}`,
    ),
  );
  const input = [
    `Book: ${project.bookTitle}`,
    `This work: ${card.title} (${CLIENT_WORK_TYPE_LABELS[card.clientType!]})`,
    `Form: ${BRIEF_TYPE_LABELS[slice.brief]}`,
    "",
    "Their answers:",
    ...rows.map((r) => `- ${r.label}: ${r.value}`),
    ...(elsewhere.length > 0 ? ["", "What else they said in their forms:", ...elsewhere] : []),
    ...(changes.length > 0 ? ["", "What changed since the last reading:", ...changes.map((c) => `- ${c}`)] : []),
  ].join("\n");

  let answered;
  try {
    answered = (await askStructured(provider, { model: config.fastModel, system: CARD_BRIEF_PROMPT, input, schema: result })).data;
  } catch {
    failedAt.set(backoff, now.getTime());
    return { cardId, status: "failed" };
  }
  const summary = clean(answered.summary);
  const open = clean(answered.open);
  if (summary.length === 0) {
    failedAt.set(backoff, now.getTime());
    return { cardId, status: "failed" };
  }

  const before = { description: card.description, descriptionDoc: card.descriptionDoc };
  const doc = withBriefBlock(
    docOf(card),
    buildBriefBlock({
      formLabel: BRIEF_TYPE_LABELS[slice.brief],
      rows,
      summary,
      openQuestions: open,
      updatedOn: dateIn(businessTimeZone(), now),
    }),
  );
  const text = plainText(doc) || null;
  const wrote = await db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(tasks).where(eq(tasks.id, card.id)).for("update");
    // The answers or the PM's text moved on while the AI was reading: leave it for the next round.
    if (!fresh || fresh.briefHash !== hash || fresh.description !== card.description) return false;
    if (fresh.briefSummaryHash === hash) return false;
    await tx
      .update(tasks)
      .set({
        description: text,
        descriptionDoc: doc,
        briefSummary: { summary, open },
        briefSummaryHash: hash,
        briefSnapshot: rowsRecord(rows),
        updatedAt: now,
      })
      .where(eq(tasks.id, card.id));
    await logAiAction(tx, {
      projectId: card.projectId,
      kind: "card_changes",
      mode: "auto",
      decision: "executed",
      summary: `Wrote what matters from the ${BRIEF_TYPE_LABELS[slice.brief]} form into "${card.title}"`,
      reason: changes.length > 0 ? "The client changed their answers" : again ? "Another of the client's forms is in" : "The client's brief is in",
      payload: { type: "update_description", cardId: card.id },
      undo: { type: "restore_description", cardId: card.id, before, afterText: text },
      key: `brief-read:${card.id}:${hash}${again ? `:${now.getTime()}` : ""}`,
      now,
    });
    return true;
  });
  if (!wrote) return skipped;

  let commented = false;
  if (update && changes.length > 0) {
    const message = [
      `The client changed their ${BRIEF_TYPE_LABELS[slice.brief]} form answers. What is different:`,
      ...changes.map((c) => `• ${c}`),
      ...(answered.changeNote.trim() && screenText(answered.changeNote).length === 0 ? ["", answered.changeNote.trim()] : []),
      "",
      "The brief section of this card's description has been updated to match.",
    ].join("\n");
    const key = `brief-change:${card.id}:${hash}`;
    const verdict = await gateCard(db, { type: "comment_card", projectId: card.projectId, cardId: card.id, message, key, now, env });
    if (verdict.verdict === "execute" && verdict.card) {
      const started = STARTED.has(card.stage);
      commented =
        (await commentAiCard(db, {
          card: verdict.card,
          message,
          mentionIds: started ? [card.assigneeId] : [],
          sources: [{ kind: "brief", briefType: slice.brief, label: `${BRIEF_TYPE_LABELS[slice.brief]} form` }],
          rationale: "The client changed their brief while this work was open",
          key,
          now,
        })) !== null;
    }
  }
  return { cardId, status: "written", commented };
}

/** Open client work whose brief is in but not yet read, a few at a time. */
export async function readCardBriefs(
  db: Db,
  provider: AiProvider,
  config: AiConfig,
  { now = new Date(), limit = 4, env = process.env }: { now?: Date; limit?: number; env?: Env } = {},
) {
  const due = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        isNull(tasks.archivedAt),
        inArray(tasks.stage, [...OPEN]),
        isNotNull(tasks.briefHash),
        or(isNull(tasks.briefSummaryHash), ne(tasks.briefSummaryHash, tasks.briefHash)),
      ),
    )
    .orderBy(asc(tasks.updatedAt))
    .limit(limit * 3);
  const done: CardBriefOutcome[] = [];
  let calls = 0;
  for (const { id } of due) {
    if (calls >= limit) break;
    const outcome = await readCardBrief(db, provider, config, id, { now, env });
    if (outcome.status !== "skipped") calls += 1;
    if (outcome.status !== "skipped") done.push(outcome);
  }
  return done;
}
