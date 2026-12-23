// A client's history, read from the records themselves: emails, calls, what people wrote down,
// work on the cards, and what the agent did. Nothing is stored twice for it.
import { and, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import { alias, type PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

import type { Db } from "../db/client";
import { agentSessions, aiActions, clients, comments, emails, leadNotes, projects, staffUsers, tasks, timelineEntries } from "../db/schema";
import { FLOW_LABELS } from "../lib/agent";
import { zonedTime } from "../lib/ai-calls";
import { HISTORY_KINDS, type HistoryItem, type HistoryKind, type HistoryPage, type RecentDto } from "../lib/client-history";
import { plainText } from "../lib/comment-doc";
import { dateIn } from "../lib/dates";
import { type StaffDto, TIMELINE_KIND_LABELS } from "../lib/domain";
import type { Actor } from "../lib/rbac";
import { ensureActor, visibleLeadsWhere } from "./access";
import { AppError } from "./errors";
import { businessTimeZone } from "./time-zone";
import { parse, parseId } from "./validation";

export const HISTORY_PAGE = 30;
const RECENT_SHOWN = 4;
const RECENT_READ = 40;

const NOTE_LABELS = { call: "Call", email: "Email", sms: "SMS", whatsapp: "WhatsApp", note: "Note" } as const;

type Scope = {
  clientId: string;
  bookIds: string[];
  kinds: readonly HistoryKind[];
  /** Only this book. What is about no one book is then left out. */
  bookId?: string;
  before?: Date;
  since?: Date;
  /** For this person: leaves out their own doings, and what the agent only prepared. */
  newsFor?: string;
  limit: number;
};

/** Up to `limit` of each kind, newest first, so any page of the whole is complete. */
async function read(db: Db, scope: Scope): Promise<HistoryItem[]> {
  const { clientId, limit, newsFor } = scope;
  const ids = scope.bookId ? [scope.bookId] : scope.bookIds;
  const has = (...kinds: HistoryKind[]) => kinds.some((k) => scope.kinds.includes(k));
  const when = (at: PgColumn): (SQL | undefined)[] => [
    scope.before ? lt(at, scope.before) : undefined,
    scope.since ? gte(at, scope.since) : undefined,
  ];
  const others = (by: PgColumn) => (newsFor ? or(isNull(by), ne(by, newsFor)) : undefined);
  const correction = alias(timelineEntries, "correction");
  // An email the agent sent is one thing that happened: beside the email, its action is left out.
  const sentIt = and(eq(emails.state, "sent"), sql`${emails.id}::text = ${aiActions.payload}->>'emailId'`);

  // What a person logged is a call or a note; the record's own changes are work.
  const entryKinds = [
    ...(has("call") ? (["call"] as const) : []),
    ...(has("note") ? (["email", "message", "note"] as const) : []),
  ];
  const [mail, calls, entries, notes, said, acts] = await Promise.all([
    has("email")
      ? db
          .select({
            mail: emails,
            byAgent: exists(db.select({ id: aiActions.id }).from(aiActions).where(and(eq(aiActions.decision, "executed"), sentIt))),
          })
          .from(emails)
          .where(and(eq(emails.clientId, clientId), scope.bookId ? eq(emails.projectId, scope.bookId) : undefined, ...when(emails.occurredAt)))
          .orderBy(desc(emails.occurredAt))
          .limit(limit)
      : [],
    has("call")
      ? db
          .select()
          .from(agentSessions)
          .where(
            and(
              eq(agentSessions.clientId, clientId),
              eq(agentSessions.mode, "phone"),
              isNotNull(agentSessions.endedAt),
              scope.bookId ? eq(agentSessions.projectId, scope.bookId) : undefined,
              ...when(agentSessions.endedAt),
            ),
          )
          .orderBy(desc(agentSessions.endedAt))
          .limit(limit)
      : [],
    ids.length && has("call", "note", "work")
      ? db
          .select({ entry: timelineEntries, by: staffUsers.name })
          .from(timelineEntries)
          .leftJoin(staffUsers, eq(timelineEntries.recordedByStaffId, staffUsers.id))
          .where(
            and(
              inArray(timelineEntries.projectId, ids),
              or(
                entryKinds.length
                  ? and(eq(timelineEntries.recordedByType, "staff"), inArray(timelineEntries.kind, entryKinds))
                  : undefined,
                // A call someone reported in a comment, which the agent wrote down for them.
                entryKinds.length
                  ? and(
                      eq(timelineEntries.recordedByType, "ai"),
                      inArray(timelineEntries.kind, entryKinds),
                      inArray(timelineEntries.kind, ["call", "message"]),
                    )
                  : undefined,
                // June's and the agent's own changes show with the call and with what the agent did.
                has("work")
                  ? and(inArray(timelineEntries.recordedByType, ["staff", "system"]), eq(timelineEntries.kind, "record_change"))
                  : undefined,
              ),
              others(timelineEntries.recordedByStaffId),
              notExists(db.select({ id: correction.id }).from(correction).where(eq(correction.correctsEntryId, timelineEntries.id))),
              ...when(timelineEntries.occurredAt),
            ),
          )
          .orderBy(desc(timelineEntries.occurredAt))
          .limit(limit)
      : [],
    !scope.bookId && has("call", "note")
      ? db
          .select({ note: leadNotes, by: staffUsers.name })
          .from(leadNotes)
          .leftJoin(staffUsers, eq(leadNotes.authorId, staffUsers.id))
          .where(
            and(
              eq(leadNotes.clientId, clientId),
              isNull(leadNotes.deletedAt),
              has("call") ? undefined : ne(leadNotes.channel, "call"),
              has("note") ? undefined : eq(leadNotes.channel, "call"),
              others(leadNotes.authorId),
              ...when(leadNotes.createdAt),
            ),
          )
          .orderBy(desc(leadNotes.createdAt))
          .limit(limit)
      : [],
    ids.length && has("work")
      ? db
          .select({ comment: comments, by: staffUsers.name, title: tasks.title, bookId: tasks.projectId })
          .from(comments)
          .innerJoin(tasks, eq(comments.taskId, tasks.id))
          .leftJoin(staffUsers, eq(comments.authorId, staffUsers.id))
          .where(
            and(
              inArray(tasks.projectId, ids),
              eq(comments.authorType, "staff"),
              isNull(comments.deletedAt),
              others(comments.authorId),
              ...when(comments.createdAt),
            ),
          )
          .orderBy(desc(comments.createdAt))
          .limit(limit)
      : [],
    ids.length && has("agent")
      ? db
          .select()
          .from(aiActions)
          .where(
            and(
              inArray(aiActions.projectId, ids),
              // What waits for a person is listed as waiting, not as news.
              newsFor ? eq(aiActions.decision, "executed") : undefined,
              has("email") ? notExists(db.select({ id: emails.id }).from(emails).where(sentIt)) : undefined,
              ...when(aiActions.createdAt),
            ),
          )
          .orderBy(desc(aiActions.createdAt))
          .limit(limit)
      : [],
  ]);

  const items: HistoryItem[] = [
    ...mail.map(({ mail: m, byAgent }) => ({
      id: m.id,
      kind: "email" as const,
      at: m.occurredAt.toISOString(),
      bookId: m.projectId,
      title: m.subject || "(no subject)",
      by: byAgent ? "AI assistant" : null,
      body: m.body,
      href: null,
      email: {
        inbound: m.state === "received",
        state: m.state,
        address: m.address,
        senderVerified: m.senderVerified,
        heldBack: m.heldBack,
      },
    })),
    ...calls.map((c) => ({
      id: c.id,
      kind: "call" as const,
      at: c.endedAt!.toISOString(),
      bookId: c.projectId,
      title: FLOW_LABELS[c.flow],
      by: "June",
      body: c.connected ? c.digest?.summary ?? null : "They did not pick up.",
      href: `/calls/${c.id}`,
    })),
    ...entries.map(({ entry, by }) => {
      const change = entry.kind === "record_change";
      return {
        id: entry.id,
        kind: change ? ("work" as const) : entry.kind === "call" ? ("call" as const) : ("note" as const),
        at: entry.occurredAt.toISOString(),
        bookId: entry.projectId,
        title: change ? entry.summary : `${TIMELINE_KIND_LABELS[entry.kind]} logged`,
        by,
        body: change ? null : entry.summary,
        href: entry.taskId ? `/projects/${entry.projectId}/tasks/${entry.taskId}` : `/projects/${entry.projectId}`,
      };
    }),
    ...notes.map(({ note, by }) => ({
      id: note.id,
      kind: note.channel === "call" ? ("call" as const) : ("note" as const),
      at: note.createdAt.toISOString(),
      bookId: null,
      title: `${NOTE_LABELS[note.channel]} logged`,
      by,
      body: note.body,
      href: null,
    })),
    ...said.map(({ comment, by, title, bookId }) => ({
      id: comment.id,
      kind: "work" as const,
      at: comment.createdAt.toISOString(),
      bookId,
      title: `Comment on “${title}”`,
      by,
      body: plainText(comment.body),
      href: `/projects/${bookId}/tasks/${comment.taskId}`,
    })),
    ...acts.map((a) => ({
      id: a.id,
      kind: "agent" as const,
      at: a.createdAt.toISOString(),
      bookId: a.projectId,
      title: a.summary,
      by: null,
      body: a.decision === "dropped" ? a.reason : null,
      href: null,
      action: { id: a.id, undoable: !!a.undo && !a.undoneAt, undone: !!a.undoneAt },
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

const historyQuery = z.strictObject({
  kind: z.enum(HISTORY_KINDS).optional(),
  book: z.uuid().optional(),
  before: z.iso.datetime().optional(),
});

/** Refuses anyone who may not read what this client wrote and said. */
async function readableBooks(db: Db, who: Actor | StaffDto, clientId: string) {
  const id = parseId(clientId);
  const actor = await ensureActor(db, who);
  const [exists] = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, id));
  if (!exists) throw new AppError(404, "Client not found");
  const visibility = await visibleLeadsWhere(db, actor, "client_comms.read");
  const [visible] = await db.select({ id: clients.id }).from(clients).where(and(eq(clients.id, id), visibility));
  if (!visible) throw new AppError(403, "Your role does not have access to this client");
  const books = await db.select({ id: projects.id }).from(projects).where(eq(projects.clientId, id));
  return { id, bookIds: books.map((b) => b.id) };
}

export async function getClientHistory(db: Db, who: Actor | StaffDto, clientId: string, input: unknown): Promise<HistoryPage> {
  const { kind, book, before } = parse(historyQuery, input);
  const { id, bookIds } = await readableBooks(db, who, clientId);
  if (book && !bookIds.includes(book)) throw new AppError(404, "That book is not this client’s");
  const items = await read(db, {
    clientId: id,
    bookIds,
    kinds: kind ? [kind] : HISTORY_KINDS,
    bookId: book,
    before: before ? new Date(before) : undefined,
    limit: HISTORY_PAGE + 1,
  });
  if (items.length <= HISTORY_PAGE) return { items, next: null };
  // The page stops before the moment of the first item left out, and the next one starts with all
  // of that moment. If one moment alone fills a page, the page is that moment.
  const cut = items[HISTORY_PAGE].at;
  const page = items.filter((item) => item.at > cut);
  if (page.length === 0) return { items: items.filter((item) => item.at === cut), next: cut };
  return { items: page, next: new Date(Date.parse(cut) + 1).toISOString() };
}

/** The start of the last working day before today, so Monday looks back to Friday. */
export function lastWorkingDay(now: Date, zone: string) {
  const day = new Date(`${dateIn(zone, now)}T12:00:00Z`);
  do day.setUTCDate(day.getUTCDate() - 1);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6);
  return zonedTime(day.toISOString().slice(0, 10), 0, zone);
}

/** News for one person: what others, the client and the agent did since the last working day. */
export async function recentHistory(
  db: Db,
  { clientId, bookIds, staffId, now = new Date() }: { clientId: string; bookIds: string[]; staffId: string; now?: Date },
): Promise<RecentDto> {
  const zone = businessTimeZone();
  const since = lastWorkingDay(now, zone);
  const items = await read(db, { clientId, bookIds, kinds: HISTORY_KINDS, since, newsFor: staffId, limit: RECENT_READ });
  // Three days back or more is over a weekend; a clock change moves it by an hour only.
  const overWeekend = dateIn(zone, new Date(since.getTime() + 36 * 3_600_000)) !== dateIn(zone, now);
  return {
    since: overWeekend ? "Friday" : "yesterday",
    items: items.slice(0, RECENT_SHOWN),
    more: Math.max(0, items.length - RECENT_SHOWN),
  };
}
