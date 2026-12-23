// Conversations staff had with the client outside the CRM, on their own phone for one, and told
// us about in an ordinary comment on a card. No button is needed, so a comment that comes from
// another system works the same way.
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  aiActions,
  aiHarnessRuns,
  comments,
  leadNotes,
  projects,
  staffUsers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import { alike } from "../../lib/ai-memory";
import { FACT_LIMITS } from "../../lib/client-facts";
import { plainText } from "../../lib/comment-doc";
import { zonedTime } from "../../lib/ai-calls";
import { dateIn, formatDate, formatDateTime } from "../../lib/dates";
import { sensitiveIn } from "../../lib/screen";
import { ANSWER_CARD, CALLBACK_CARD } from "../agent/report";
import { addAiComment } from "../comments";
import { endFactsFrom, factsFrom, listFacts, moveFacts, rememberFacts, resolveSource } from "../memory/facts";
import { businessTimeZone } from "../time-zone";
import { autonomyFor, isDuplicate, logAiAction } from "./autopilot";

type Env = Record<string, string | undefined>;

/** How far back a comment may be and still be logged. */
const REPORT_DAYS = 7;
/** How long before the comment the call may have been. */
const CALL_DAYS = 14;
const LOGGED = "log_call";
/** How long after a card is closed people have to say what happened. */
const ASK_AFTER_MINUTES = 15;
const ASK_WITHIN_DAYS = 3;

export type ReportedCall = {
  commentId: string;
  kind: "call" | "message";
  /** The day it happened, when that is not the day of the comment. */
  calledOn: string | null;
  /** The time they gave, as HH:MM. Without one the time of the comment stands. */
  calledAt: string | null;
  /** What the client said and wants, not a list of what was talked about. */
  clientSaid: string;
  agreed: string[];
  /** What the client said they would send or do, each a full sentence. Kept as facts for a person to confirm. */
  clientWillDo: string[];
  price: string | null;
  deadline: string | null;
  /** Talked about without agreeing, or promised an answer. */
  stillOpen: string[];
  /** What the person who wrote the comment is asked to make clear. */
  unclear: string[];
  /** It puts right what was logged before on the same card. */
  corrects: boolean;
  /** For a correction: whether each fact remembered from the earlier report still holds. */
  earlierFacts: { factId: string; stillTrue: boolean }[];
};

const numbersIn = (text: string) => (text.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

/** One sentence that only names topics tells nobody what the client said. */
const onlyTopics = (text: string) =>
  text.trim().split(/[.!?]\s+/).length === 1 &&
  /\b(regarding|concerning)\b|^(\S+ ){0,3}(discussed|spoke|talked|called|covered|reviewed|went over)\b/i.test(text.trim());

/** Everything people wrote in the comments that calls on this card were logged from. */
async function reportedOn(db: Db, cardId: string) {
  const rows = await db
    .select({ body: comments.body })
    .from(aiActions)
    .innerJoin(comments, sql`${comments.id}::text = ${aiActions.payload}->>'commentId'`)
    .where(
      and(
        sql`${aiActions.payload}->>'type' = ${LOGGED}`,
        sql`${aiActions.payload}->>'cardId' = ${cardId}`,
        isNull(comments.deletedAt),
      ),
    );
  return rows.map((r) => plainText(r.body)).join("\n");
}

/** The last call logged from each of these cards. */
export async function loggedCalls(db: Db, cardIds: string[]) {
  const last = new Map<string, { entryId: string; commentId: string; summary: string }>();
  if (cardIds.length === 0) return last;
  const rows = await db
    .select({ payload: aiActions.payload, summary: timelineEntries.summary })
    .from(aiActions)
    .innerJoin(timelineEntries, sql`${timelineEntries.id}::text = ${aiActions.payload}->>'entryId'`)
    .where(and(sql`${aiActions.payload}->>'type' = ${LOGGED}`, inArray(sql<string>`${aiActions.payload}->>'cardId'`, cardIds)))
    .orderBy(desc(aiActions.createdAt));
  for (const { payload, summary } of rows) {
    const { cardId, entryId, commentId } = payload as { cardId: string; entryId: string; commentId: string };
    if (!last.has(cardId)) last.set(cardId, { entryId, commentId, summary });
  }
  return last;
}

/**
 * Writes the call into the client's history, saying who reported it, and answers on the card with
 * what was understood, so that a mistake is seen and put right there.
 */
export async function logReportedCall(
  db: Db,
  input: ReportedCall & { projectId: string; now: Date; env?: Env },
): Promise<{ ok: true; entryId: string; reply: string } | { ok: false; error: string }> {
  const { projectId, now } = input;
  const no = (error: string) => ({ ok: false as const, error });
  const autonomy = await autonomyFor(db, "card_changes", projectId, input.env);
  if (autonomy.mode !== "auto") return no("You may not log calls on this book. Ask the PM in your plan instead.");

  const [found] = await db
    .select({ comment: comments, card: tasks, by: staffUsers.name, clientId: projects.clientId })
    .from(comments)
    .innerJoin(tasks, eq(comments.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(staffUsers, eq(comments.authorId, staffUsers.id))
    .where(
      and(
        eq(comments.id, input.commentId),
        eq(tasks.projectId, projectId),
        eq(comments.authorType, "staff"),
        isNull(comments.deletedAt),
        isNull(tasks.archivedAt),
        ne(tasks.stage, "cancelled"),
        gt(comments.createdAt, new Date(now.getTime() - REPORT_DAYS * 86_400_000)),
      ),
    );
  if (!found) return no("That is not a recent comment by a person on this book");
  const { comment, card, by, clientId } = found;
  if (onlyTopics(input.clientSaid)) {
    return no("`clientSaid` only names topics. Write what the client has, wants and asked, such as: They have no website and want a simple one readers can find.");
  }

  const earlier = (await loggedCalls(db, [card.id])).get(card.id);
  if (input.corrects && !earlier) return no("No call is logged on this card yet, so there is nothing to correct");

  // A price nobody wrote must not end up in the record. A correction seldom repeats it.
  const said = plainText(comment.body);
  const written = numbersIn(input.corrects ? `${said}\n${await reportedOn(db, card.id)}` : said);
  if (input.price && !numbersIn(input.price).every((n) => written.includes(n))) {
    return no("That price is not in the comment. Leave it out, and put it under `unclear`.");
  }
  // What the earlier report taught us is lost, or kept though wrong, unless each fact is looked at.
  const held = input.corrects ? await factsFrom(db, earlier!.commentId) : [];
  const verdicts = new Map(input.earlierFacts.map((f) => [f.factId, f.stillTrue]));
  const unjudged = held.filter((f) => !verdicts.has(f.id));
  if (unjudged.length > 0) {
    return no(
      `Say in \`earlierFacts\` whether each of these still holds after the correction: ${unjudged.map((f) => `${f.id} "${f.text}"`).join("; ")}`,
    );
  }
  const source = await resolveSource(db, clientId, { kind: "comment", id: comment.id });
  if (!source.ok) return no(source.error);

  const zone = businessTimeZone();
  const writtenOn = dateIn(zone, comment.createdAt);
  const day = input.calledOn ?? writtenOn;
  const [hour, minute] = (input.calledAt ?? "0:0").split(":").map(Number);
  const happened = input.calledAt ? zonedTime(day, hour * 60 + minute, zone) : comment.createdAt;
  const tooOld = new Date(comment.createdAt.getTime() - CALL_DAYS * 86_400_000);
  if (day > writtenOn || happened > comment.createdAt || day < dateIn(zone, tooOld)) {
    return no("The call cannot be after the comment or long before it. Check the day and time, or leave them out");
  }
  const when = input.calledAt
    ? `on ${formatDateTime(happened.toISOString(), zone)}`
    : `on ${formatDate(day)}`;

  const what = input.kind === "call" ? "call" : "message";
  const facts = [
    input.agreed.length > 0 ? `Agreed: ${input.agreed.join("; ")}.` : "Nothing was agreed yet.",
    ...(input.clientWillDo.length > 0 ? [`The client's part: ${input.clientWillDo.map((w) => w.replace(/\.$/, "")).join("; ")}.`] : []),
    ...(input.price ? [`Price: ${input.price}.`] : []),
    ...(input.deadline ? [`Needed by: ${formatDate(input.deadline)}.`] : []),
    ...(input.stillOpen.length > 0 ? [`Still open: ${input.stillOpen.join("; ")}.`] : []),
  ];
  const summary = [`${by} reported a ${what} with the client ${when}.`, input.clientSaid, ...facts].join(" ").slice(0, 2000);
  const reply = [
    input.corrects ? "Corrected in the client's history." : `Logged in the client's history as your ${what} with them ${when}.`,
    `What the client said: ${input.clientSaid}`,
    ...facts,
    ...(input.unclear.length > 0 ? ["Please tell me:", ...input.unclear.map((q) => `- ${q}`)] : []),
    "If any of this is wrong, say so here and I will put it right.",
  ].join("\n");
  if (sensitiveIn(`${summary}\n${reply}`).length > 0) return no("Leave private details out of the log");

  try {
    const entryId = await db.transaction(async (tx) => {
      const [entry] = await tx
        .insert(timelineEntries)
        .values({
          projectId,
          taskId: card.id,
          occurredAt: happened,
          recordedAt: now,
          // Written by the AI, so it is never taken for the person's own words.
          recordedByType: "ai",
          kind: input.kind,
          summary,
          correctsEntryId: input.corrects ? earlier!.entryId : null,
        })
        .returning({ id: timelineEntries.id });
      if (input.corrects) {
        await moveFacts(tx, held.filter((f) => verdicts.get(f.id)).map((f) => f.id), source.source, now);
        await endFactsFrom(tx, earlier!.commentId, "The call it came from was corrected", now);
      }
      const known = (await listFacts(tx, clientId)).filter((f) => f.kind === "client_task" && f.bookId === projectId);
      await rememberFacts(
        tx,
        clientId,
        input.clientWillDo
          .filter((text) => !known.some((f) => alike(f.text, text)))
          .map((text) => ({
            fact: { kind: "client_task" as const, bookId: projectId, text: text.slice(0, FACT_LIMITS.text), happenedOn: day },
            source: source.source,
          })),
        { staffId: null, confirmed: false },
        now,
      );
      const posted = await addAiComment(tx, {
        projectId,
        taskId: card.id,
        parentId: comment.id,
        message: reply,
        mentionIds: [comment.authorId!],
        sources: [],
        now,
        skipRepeats: false,
      });
      await logAiAction(tx, {
        projectId,
        kind: "card_changes",
        mode: "auto",
        decision: "executed",
        summary: `${input.corrects ? "Corrected" : "Logged"} a ${what} with the client that ${by} reported on "${card.title}"`,
        payload: { type: LOGGED, cardId: card.id, commentId: comment.id, entryId: entry.id, replyId: posted.id },
        key: `reported-call:${comment.id}`,
        now,
      });
      return entry.id;
    });
    return { ok: true, entryId, reply };
  } catch (error) {
    if (isDuplicate(error)) return no("That comment has already been logged");
    throw error;
  }
}

/** Cards June or a person made to have someone speak to the client. */
const speaksToClient = or(
  sql`starts_with(${tasks.title}, ${ANSWER_CARD})`,
  sql`starts_with(${tasks.title}, ${CALLBACK_CARD})`,
  sql`${tasks.title} ~* '^(call|phone|ring|speak (to|with)|talk to) (the )?(client|author)\\M'`,
);

/**
 * For the worker: a card to speak to the client was completed and nothing says what came of it, so
 * whoever closed it is asked, once. Needs no model, so it works while the AI is stopped.
 */
export async function askForCallReports(db: Db, now = new Date(), env: Env = process.env) {
  const closed = await db
    .select({ card: tasks, clientId: projects.clientId, closedAt: timelineEntries.recordedAt, closedBy: timelineEntries.recordedByStaffId })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .innerJoin(
      timelineEntries,
      and(
        eq(timelineEntries.taskId, tasks.id),
        eq(timelineEntries.recordedByType, "staff"),
        sql`${timelineEntries.changes} @> '[{"field":"stage","to":"completed"}]'::jsonb`,
      ),
    )
    .where(
      and(
        eq(tasks.stage, "completed"),
        isNull(tasks.archivedAt),
        isNull(tasks.clientType),
        eq(projects.state, "active"),
        speaksToClient,
        gt(timelineEntries.recordedAt, new Date(now.getTime() - ASK_WITHIN_DAYS * 86_400_000)),
      ),
    )
    .orderBy(desc(timelineEntries.recordedAt));

  let asked = 0;
  const seen = new Set<string>();
  for (const { card, clientId, closedAt, closedBy } of closed) {
    // Only the last time it was closed counts.
    if (seen.has(card.id)) continue;
    seen.add(card.id);
    if (closedAt.getTime() > now.getTime() - ASK_AFTER_MINUTES * 60_000) continue;
    if ((await autonomyFor(db, "card_changes", card.projectId, env)).mode !== "auto") continue;
    if ((await loggedCalls(db, [card.id])).size > 0) continue;

    const [logged] = await db
      .select({ id: timelineEntries.id })
      .from(timelineEntries)
      .where(
        and(
          eq(timelineEntries.projectId, card.projectId),
          eq(timelineEntries.recordedByType, "staff"),
          ne(timelineEntries.kind, "record_change"),
          gt(timelineEntries.recordedAt, card.createdAt),
        ),
      )
      .limit(1);
    const [noted] = await db
      .select({ id: leadNotes.id })
      .from(leadNotes)
      .where(and(eq(leadNotes.clientId, clientId), isNull(leadNotes.deletedAt), ne(leadNotes.channel, "note"), gt(leadNotes.createdAt, card.createdAt)))
      .limit(1);
    if (logged || noted) continue;

    // A comment the agent has not read yet may be the report, so it is left to the agent first.
    const [last] = await db
      .select({ at: comments.createdAt })
      .from(comments)
      .where(and(eq(comments.taskId, card.id), eq(comments.authorType, "staff"), isNull(comments.deletedAt)))
      .orderBy(desc(comments.createdAt))
      .limit(1);
    if (last) {
      const [read] = await db
        .select({ id: aiHarnessRuns.id })
        .from(aiHarnessRuns)
        .where(
          and(
            eq(aiHarnessRuns.clientId, clientId),
            eq(aiHarnessRuns.agent, "client_agent"),
            eq(aiHarnessRuns.status, "completed"),
            isNotNull(aiHarnessRuns.startedAt),
            gt(aiHarnessRuns.startedAt, last.at),
            lte(aiHarnessRuns.startedAt, now),
          ),
        )
        .limit(1);
      if (!read) continue;
    }

    try {
      await db.transaction(async (tx) => {
        await logAiAction(tx, {
          projectId: card.projectId,
          kind: "card_changes",
          mode: "auto",
          decision: "executed",
          summary: `Asked what came of "${card.title}"`,
          payload: { type: "ask_call_report", cardId: card.id },
          key: `ask-call-report:${card.id}`,
          now,
        });
        await addAiComment(tx, {
          projectId: card.projectId,
          taskId: card.id,
          message:
            "This was completed, but nothing here says what came of it. Did you reach the client? Please reply with what was discussed, what was agreed, and any price or deadline.",
          mentionIds: closedBy ? [closedBy] : [],
          sources: [],
          now,
          skipRepeats: false,
        });
      });
      asked += 1;
    } catch (error) {
      if (!isDuplicate(error)) throw error;
    }
  }
  return asked;
}
