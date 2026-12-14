// What June remembers, across calls and within one. Across calls: what changed since
// she last spoke with the client, what the last few calls came to, and what the team
// said it would do. Within a call: an agenda of what matters now, and what has already
// been covered, so a long call keeps its thread without going over the same ground.
import { and, desc, eq, gt, inArray, isNotNull, ne } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentSessions, emails, formResponses, projects, tasks } from "../../db/schema";
import type { AgentContext } from "../../lib/agent";
import { dateIn } from "../../lib/dates";
import { STAGE_LABELS } from "../../lib/domain";
import { BRIEF_TYPE_LABELS } from "../../lib/intake";
import { CALL_STATE_LIMITS, type CallState, EMPTY_CALL_STATE } from "../../lib/june";
import { redactText } from "../../lib/screen";
import { listClientSafeEntries } from "../status";
import { businessTimeZone } from "../time-zone";
import { missingQuestions } from "./questions";
import { ANSWER_CARD, CALLBACK_CARD, TAKE_OVER_CARD } from "./report";
import type { SessionRow } from "./sessions";

const DAY = 86_400_000;
const LOOP_DAYS = 60;
const UNANSWERED_DAYS = 21;
const DUE_SOON_DAYS = 14;

const masked = (text: string) => redactText(text).text;
const day = (at: Date) => dateIn(businessTimeZone(), at);

/** The client's books, this call's first. */
export async function clientBooks(db: Db, session: SessionRow) {
  const rows = await db
    .select({ id: projects.id, title: projects.bookTitle, stage: projects.stage, state: projects.state })
    .from(projects)
    .where(and(eq(projects.clientId, session.clientId), ne(projects.state, "cancelled")));
  return rows
    .map((r) => ({ id: r.id, title: r.title, stage: STAGE_LABELS[r.stage], thisCall: r.id === session.projectId }))
    .sort((a, b) => Number(b.thisCall) - Number(a.thisCall));
}

/** The last finished call with this client before this one. */
async function previousCall(db: Db, session: SessionRow) {
  const [previous] = await db
    .select({ endedAt: agentSessions.endedAt })
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.clientId, session.clientId),
        ne(agentSessions.id, session.id),
        isNotNull(agentSessions.endedAt),
        eq(agentSessions.mode, session.mode),
      ),
    )
    .orderBy(desc(agentSessions.endedAt))
    .limit(1);
  return previous?.endedAt ?? null;
}

/** What has happened since June last spoke with this client. */
export async function sinceLastCall(db: Db, session: SessionRow, now = new Date()) {
  const since = await previousCall(db, session);
  if (!since) return { firstCall: true as const };
  const books = await clientBooks(db, session);
  const updates: { book: string; on: string; what: string }[] = [];
  for (const book of books) {
    for (const entry of await listClientSafeEntries(db, book.id)) {
      if (new Date(entry.occurredAt) > since) {
        updates.push({ book: book.title, on: day(new Date(entry.occurredAt)), what: masked(entry.summary) });
      }
    }
  }
  const mail = await db
    .select({ state: emails.state, subject: emails.subject, automatic: emails.automatic })
    .from(emails)
    .where(and(eq(emails.clientId, session.clientId), gt(emails.occurredAt, since)));
  const fromClient = mail.filter((m) => m.state === "received" && !m.automatic);
  const forms = books.length
    ? await db
        .select({ form: formResponses.form, at: formResponses.submittedAt })
        .from(formResponses)
        .where(and(inArray(formResponses.projectId, books.map((b) => b.id)), gt(formResponses.submittedAt, since)))
    : [];
  return {
    firstCall: false as const,
    lastCallOn: day(since),
    daysAgo: Math.floor((now.getTime() - since.getTime()) / DAY),
    updates: updates.sort((a, b) => b.on.localeCompare(a.on)).slice(0, 10),
    emailsFromClient: fromClient.map((m) => masked(m.subject)).slice(0, 6),
    emailsSentToClient: mail.filter((m) => m.state === "sent").length,
    formsReceived: forms.map((f) => ({ form: BRIEF_TYPE_LABELS[f.form], on: day(f.at) })),
  };
}

/** What the last few calls came to, newest first. */
export async function lastCalls(db: Db, session: SessionRow, limit = 3) {
  const rows = await db
    .select({ at: agentSessions.endedAt, digest: agentSessions.digest })
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.clientId, session.clientId),
        ne(agentSessions.id, session.id),
        isNotNull(agentSessions.digest),
      ),
    )
    .orderBy(desc(agentSessions.endedAt))
    .limit(limit);
  return rows.flatMap(({ at, digest }) =>
    digest && at
      ? [
          {
            on: day(at),
            summary: digest.summary,
            confirmed: digest.confirmed,
            weSaidWeWould: digest.weSaidWeWould,
            openQuestions: digest.openQuestions,
            mood: digest.mood,
          },
        ]
      : [],
  );
}

const PREFIXES = [ANSWER_CARD, CALLBACK_CARD, TAKE_OVER_CARD];

/** What earlier calls asked the team to do, and whether it is done. */
export async function openLoops(db: Db, session: SessionRow, now = new Date()) {
  const rows = await db
    .select({ id: tasks.id, title: tasks.title, stage: tasks.stage, at: tasks.createdAt })
    .from(tasks)
    .innerJoin(agentSessions, eq(tasks.agentSessionId, agentSessions.id))
    .where(
      and(
        eq(agentSessions.clientId, session.clientId),
        ne(agentSessions.id, session.id),
        gt(tasks.createdAt, new Date(now.getTime() - LOOP_DAYS * DAY)),
        ne(tasks.stage, "cancelled"),
      ),
    )
    .orderBy(desc(tasks.createdAt));
  return rows
    .filter((r) => !/^Voicemail left/.test(r.title))
    .map((r) => {
      const prefix = PREFIXES.find((p) => r.title.startsWith(p));
      return {
        id: r.id,
        kind: prefix === CALLBACK_CARD ? "callback" : prefix === TAKE_OVER_CARD ? "handover" : "question",
        about: masked(prefix ? r.title.slice(prefix.length) : r.title),
        askedOn: day(r.at),
        done: r.stage === "completed",
      };
    })
    .sort((a, b) => Number(a.done) - Number(b.done))
    .slice(0, 8);
}

export type AgendaItem = {
  id: string;
  kind:
    | "needs_person"
    | "late"
    | "waiting_on_client"
    | "unanswered_email"
    | "open_loop"
    | "brief_questions"
    | "due_soon";
  about: string;
  covered: boolean;
};

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);

/** What matters on this call, most pressing first, and whether it has been talked about yet. */
export async function buildAgenda(
  db: Db,
  session: SessionRow,
  context: AgentContext,
  now = new Date(),
): Promise<AgendaItem[]> {
  const covered = new Set((session.callState ?? EMPTY_CALL_STATE).covered);
  const items: Omit<AgendaItem, "covered">[] = [];
  const add = (kind: AgendaItem["kind"], about: string, key = about) =>
    items.push({ id: `${kind}:${slug(key)}`, kind, about });

  if (context.rules.needsPerson) add("needs_person", "Something on the account needs a person: listen, reassure, offer a call from the team", "account");
  for (const d of context.deliverables) {
    if (d.nextMove === "team" && d.overdue) add("late", `${d.title} is running late`, d.title);
  }
  for (const action of context.clientActions) add("waiting_on_client", action);

  const since = new Date(now.getTime() - UNANSWERED_DAYS * DAY);
  const mail = await db
    .select({ id: emails.id, state: emails.state, subject: emails.subject, at: emails.occurredAt, automatic: emails.automatic })
    .from(emails)
    .where(and(eq(emails.clientId, session.clientId), gt(emails.occurredAt, since)))
    .orderBy(desc(emails.occurredAt));
  const lastSent = mail.find((m) => m.state === "sent")?.at ?? null;
  for (const m of mail) {
    if (m.state === "received" && !m.automatic && (!lastSent || m.at > lastSent)) {
      add("unanswered_email", `Their email "${masked(m.subject)}" from ${day(m.at)} has no reply yet`, m.id);
    }
  }

  for (const loop of await openLoops(db, session, now)) {
    if (!loop.done) add("open_loop", `From an earlier call, still open: ${loop.about}`, loop.id);
  }

  const { remaining } = await missingQuestions(db, session.projectId);
  if (remaining > 0) add("brief_questions", `${remaining} brief question${remaining === 1 ? "" : "s"} still unanswered`, "brief");

  const soon = dateIn(businessTimeZone(), new Date(now.getTime() + DUE_SOON_DAYS * DAY));
  for (const d of context.deliverables) {
    if (d.nextMove === "team" && !d.overdue && d.dueDate && d.dueDate <= soon) {
      add("due_soon", `${d.title} is due ${d.dueDate}`, d.title);
    }
  }

  const seen = new Set<string>();
  return items
    .filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)))
    .map((item) => ({ ...item, covered: covered.has(item.id) }));
}

export type CallStateChange = {
  covered?: string[];
  confirmed?: { topic: string; fact: string }[];
  note?: string;
};

/** Adds to what this call has covered. Returns the whole of it, kept short. */
export async function updateCallState(db: Db, session: SessionRow, change: CallStateChange, now = new Date()) {
  const state: CallState = structuredClone(session.callState ?? EMPTY_CALL_STATE);
  for (const id of change.covered ?? []) if (!state.covered.includes(id)) state.covered.push(id);
  for (const { topic, fact } of change.confirmed ?? []) {
    const clean = { topic: masked(topic).slice(0, 80), fact: masked(fact).slice(0, CALL_STATE_LIMITS.text) };
    // The latest word on a topic replaces the earlier one.
    state.confirmed = [...state.confirmed.filter((c) => c.topic !== clean.topic), clean].slice(-CALL_STATE_LIMITS.confirmed);
  }
  if (change.note) state.notes = [...state.notes, masked(change.note).slice(0, CALL_STATE_LIMITS.text)].slice(-CALL_STATE_LIMITS.notes);
  await db.update(agentSessions).set({ callState: state, updatedAt: now }).where(eq(agentSessions.id, session.id));
  session.callState = state;
  return state;
}
