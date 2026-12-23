// Every call with a client in one place: June's, and the ones people made and told us about.
import { and, desc, eq, inArray, isNull, notExists, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import { agentSessions, clients, leadNotes, projects, scheduledCalls, staffUsers, timelineEntries } from "../db/schema";
import { END_REASON_LABELS } from "../lib/agent";
import type { CallLogDto, CallsDto, UpcomingCallDto } from "../lib/calls";
import type { StaffDto } from "../lib/domain";
import { maskPhone } from "../lib/june";
import { can } from "../lib/rbac";
import { ensureActor, visibleLeadsWhere, visibleProjectsWhere } from "./access";
import { listFlowSwitches } from "./agent/settings";
import { gateCall } from "./ai/policy";
import { businessTimeZone } from "./time-zone";

type Env = Record<string, string | undefined>;

const LOG_SHOWN = 60;

export async function getCalls(
  db: Db,
  staff: StaffDto,
  { now = new Date(), env = process.env }: { now?: Date; env?: Env } = {},
): Promise<CallsDto> {
  const actor = await ensureActor(db, staff);
  const seen: SQL | undefined = await visibleLeadsWhere(db, actor, "client_comms.read");
  const writes = can(actor, "client_comms.write");
  const mine = writes
    ? await db
        .select({ projectId: projects.id, bookTitle: projects.bookTitle, clientName: clients.name, phone: clients.phone, state: projects.state })
        .from(projects)
        .innerJoin(clients, eq(projects.clientId, clients.id))
        .where(await visibleProjectsWhere(db, actor, "client_comms.write"))
        .orderBy(clients.name, projects.bookTitle)
    : [];
  const manages = new Set(mine.map((b) => b.projectId));
  const of = { projectId: projects.id, bookTitle: projects.bookTitle, clientId: clients.id, clientName: clients.name };

  const sessions = await db
    .select({ ...of, session: agentSessions })
    .from(agentSessions)
    .innerJoin(projects, eq(agentSessions.projectId, projects.id))
    .innerJoin(clients, eq(agentSessions.clientId, clients.id))
    .where(and(eq(agentSessions.mode, "phone"), seen))
    .orderBy(desc(agentSessions.createdAt))
    .limit(LOG_SHOWN);
  const isLive = (s: typeof agentSessions.$inferSelect) => !s.endedAt && s.expiresAt > now;

  const queued = await db
    .select({ ...of, call: scheduledCalls, phone: clients.phone, zone: clients.timeZone, approvedBy: staffUsers.name })
    .from(scheduledCalls)
    .innerJoin(projects, eq(scheduledCalls.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(staffUsers, eq(scheduledCalls.approvedById, staffUsers.id))
    .where(and(inArray(scheduledCalls.state, ["queued", "held"]), seen))
    .orderBy(scheduledCalls.earliestAt);
  const upcoming: UpcomingCallDto[] = [];
  for (const { call, phone, zone, approvedBy, ...book } of queued) {
    let blocker: string | null = null;
    if (call.state === "queued") {
      const { verdict, reasons } = await gateCall(db, call, { now, env });
      // A call that is not due yet waits for its time, which its dates already say.
      if (verdict === "cancel" || verdict === "hold" || (verdict === "wait" && call.earliestAt <= now)) {
        blocker = reasons.join("; ");
      }
    }
    upcoming.push({
      ...book,
      id: call.id,
      flow: call.flow,
      state: call.state as "queued" | "held",
      earliestAt: call.earliestAt.toISOString(),
      latestAt: call.latestAt.toISOString(),
      timeZone: zone || businessTimeZone(),
      phone: phone ? maskPhone(phone) : null,
      reason: call.reason,
      approvedBy,
      blocker,
      canManage: manages.has(book.projectId),
    });
  }

  // Calls that were never placed. One that was placed shows with its session.
  const dropped = await db
    .select({ ...of, call: scheduledCalls })
    .from(scheduledCalls)
    .innerJoin(projects, eq(scheduledCalls.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(inArray(scheduledCalls.state, ["failed", "cancelled"]), isNull(scheduledCalls.sessionId), seen))
    .orderBy(desc(scheduledCalls.updatedAt))
    .limit(LOG_SHOWN);

  const correction = alias(timelineEntries, "correction");
  const reported = await db
    .select({ ...of, entry: timelineEntries, by: staffUsers.name })
    .from(timelineEntries)
    .innerJoin(projects, eq(timelineEntries.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(staffUsers, eq(timelineEntries.recordedByStaffId, staffUsers.id))
    .where(
      and(
        eq(timelineEntries.kind, "call"),
        // Staff's own entries, and what the agent wrote down from their comments.
        inArray(timelineEntries.recordedByType, ["staff", "ai"]),
        notExists(db.select({ id: correction.id }).from(correction).where(eq(correction.correctsEntryId, timelineEntries.id))),
        seen,
      ),
    )
    .orderBy(desc(timelineEntries.occurredAt))
    .limit(LOG_SHOWN);

  const notes = await db
    .select({ clientId: clients.id, clientName: clients.name, note: leadNotes, by: staffUsers.name })
    .from(leadNotes)
    .innerJoin(clients, eq(leadNotes.clientId, clients.id))
    .leftJoin(staffUsers, eq(leadNotes.authorId, staffUsers.id))
    .where(and(eq(leadNotes.channel, "call"), isNull(leadNotes.deletedAt), seen))
    .orderBy(desc(leadNotes.createdAt))
    .limit(LOG_SHOWN);

  const none = { agreed: [], promised: [], open: [] };
  const log: CallLogDto[] = [
    ...sessions
      .filter(({ session }) => !isLive(session))
      .map(({ session: s, ...book }): CallLogDto => {
        const missed = !s.connected || s.endReason === "voicemail";
        return {
          ...book,
          id: `session:${s.id}`,
          by: "agent",
          flow: s.flow,
          who: null,
          at: s.createdAt.toISOString(),
          minutes: s.endedAt && !missed ? Math.max(1, Math.round((s.endedAt.getTime() - s.createdAt.getTime()) / 60_000)) : null,
          outcome: s.endReason === "voicemail" || !missed ? (s.endReason ? END_REASON_LABELS[s.endReason] : "Ran out of time") : "Not reached",
          missed,
          summary: s.digest?.summary ?? null,
          agreed: s.digest?.confirmed ?? [],
          promised: s.digest?.weSaidWeWould ?? [],
          open: s.digest?.openQuestions ?? [],
          sessionId: s.id,
        };
      }),
    ...dropped.map(({ call, ...book }): CallLogDto => ({
      ...book,
      ...none,
      id: `call:${call.id}`,
      by: "agent",
      flow: call.flow,
      who: null,
      at: call.updatedAt.toISOString(),
      minutes: null,
      outcome: call.state === "failed" ? "Could not be placed" : "Cancelled",
      missed: true,
      summary: call.reason,
      sessionId: null,
    })),
    ...reported.map(({ entry, by, ...book }): CallLogDto => ({
      ...book,
      ...none,
      id: `entry:${entry.id}`,
      by: "team",
      flow: null,
      who: by ?? /^(.{1,80}?) reported a call/.exec(entry.summary)?.[1] ?? null,
      at: entry.occurredAt.toISOString(),
      minutes: null,
      outcome: "Reported",
      missed: false,
      summary: entry.summary,
      sessionId: null,
    })),
    ...notes.map(({ note, by, clientId, clientName }): CallLogDto => ({
      ...none,
      projectId: null,
      bookTitle: null,
      clientId,
      clientName,
      id: `note:${note.id}`,
      by: "team",
      flow: null,
      who: by,
      at: note.createdAt.toISOString(),
      minutes: null,
      outcome: "Reported",
      missed: false,
      summary: note.body,
      sessionId: null,
    })),
  ];

  return {
    live: sessions
      .filter(({ session }) => isLive(session))
      .map(({ session, ...book }) => ({
        ...book,
        sessionId: session.id,
        flow: session.flow,
        startedAt: session.createdAt.toISOString(),
        canManage: manages.has(book.projectId),
      })),
    upcoming,
    log: log.toSorted((a, b) => b.at.localeCompare(a.at)).slice(0, LOG_SHOWN),
    books: mine
      .filter((b) => b.state === "active")
      .map(({ projectId, bookTitle, clientName, phone }) => ({ projectId, bookTitle, clientName, hasPhone: !!phone })),
    agents: (await listFlowSwitches(db)).map(({ flow, enabled }) => ({ flow, on: enabled })),
  };
}
