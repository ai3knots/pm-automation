// What people wrote down about a client: calls, emails and messages they logged on a book's
// timeline, and the notes on the client's own page. For staff and the internal agent only.
import { and, desc, eq, gt, inArray, isNull, lte, ne, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../../db/client";
import { agentProposals, leadNotes, staffUsers, timelineEntries } from "../../db/schema";
import { redactText } from "../../lib/screen";

const NOTE_CHARS = 1500;

export type TeamNote = {
  id: string;
  /** Null: written on the client's page, so about no one book. */
  bookId: string | null;
  channel: string;
  /** When it took place, which may be before it was written down. */
  happenedAt: string;
  by: string | null;
  text: string;
};

/** Newest first. An entry corrected since is left out: its correction stands for it. */
export async function teamNotes(
  db: Db,
  scope: { clientId: string | null; bookIds: string[]; since?: Date; now?: Date; limit?: number },
): Promise<TeamNote[]> {
  const limit = scope.limit ?? 20;
  const correction = alias(timelineEntries, "correction");
  // June's own updates are saved in the name of whoever approved them. That is no call of theirs.
  const fromJune = scope.bookIds.length
    ? await db
        .select({ bookId: agentProposals.projectId, payload: agentProposals.payload })
        .from(agentProposals)
        .where(
          and(
            inArray(agentProposals.projectId, scope.bookIds),
            eq(agentProposals.status, "approved"),
            sql`${agentProposals.payload}->>'kind' = 'client_update'`,
          ),
        )
    : [];
  const junes = new Set(
    fromJune.flatMap(({ bookId, payload }) => (payload.kind === "client_update" ? [`${bookId}:${payload.summary.trim()}`] : [])),
  );
  const [logged, written] = await Promise.all([
    scope.bookIds.length
      ? db
          .select({ entry: timelineEntries, by: staffUsers.name })
          .from(timelineEntries)
          .leftJoin(staffUsers, eq(timelineEntries.recordedByStaffId, staffUsers.id))
          .where(
            and(
              inArray(timelineEntries.projectId, scope.bookIds),
              eq(timelineEntries.recordedByType, "staff"),
              ne(timelineEntries.kind, "record_change"),
              scope.since ? gt(timelineEntries.recordedAt, scope.since) : undefined,
              scope.now ? lte(timelineEntries.recordedAt, scope.now) : undefined,
              notExists(
                db.select({ id: correction.id }).from(correction).where(eq(correction.correctsEntryId, timelineEntries.id)),
              ),
            ),
          )
          .orderBy(desc(timelineEntries.recordedAt))
          .limit(limit)
      : [],
    scope.clientId
      ? db
          .select({ note: leadNotes, by: staffUsers.name })
          .from(leadNotes)
          .leftJoin(staffUsers, eq(leadNotes.authorId, staffUsers.id))
          .where(
            and(
              eq(leadNotes.clientId, scope.clientId),
              isNull(leadNotes.deletedAt),
              scope.since ? gt(leadNotes.createdAt, scope.since) : undefined,
              scope.now ? lte(leadNotes.createdAt, scope.now) : undefined,
            ),
          )
          .orderBy(desc(leadNotes.createdAt))
          .limit(limit)
      : [],
  ]);
  const shown = (text: string) => redactText(text).text.slice(0, NOTE_CHARS);
  return [
    ...logged.filter(({ entry }) => !junes.has(`${entry.projectId}:${entry.summary.trim()}`)).map(({ entry, by }) => ({
      recorded: entry.recordedAt,
      note: {
        id: entry.id,
        bookId: entry.projectId,
        channel: entry.kind,
        happenedAt: entry.occurredAt.toISOString(),
        by,
        text: shown(entry.summary),
      },
    })),
    ...written.map(({ note, by }) => ({
      recorded: note.createdAt,
      note: {
        id: note.id,
        bookId: null,
        channel: note.channel,
        happenedAt: note.createdAt.toISOString(),
        by,
        text: shown(note.body),
      },
    })),
  ]
    .sort((a, b) => b.recorded.getTime() - a.recorded.getTime())
    .slice(0, limit)
    .map((r) => r.note);
}
