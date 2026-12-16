// What June remembers, across calls and within one. Across calls: what changed since
// she last spoke with the client, what the last few calls came to, and what the team
// said it would do. Within a call: an agenda of what matters now, and what has already
// been covered, so a long call keeps its thread without going over the same ground.
import { and, desc, eq, gt, inArray, isNotNull, ne } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentSessions, emails, formResponses, projects } from "../../db/schema";
import type { AgentContext } from "../../lib/agent";
import { dateIn } from "../../lib/dates";
import { type ClientWorkType, spokenTitle, STAGE_LABELS } from "../../lib/domain";
import { BRIEF_TYPE_LABELS } from "../../lib/intake";
import { CALL_STATE_LIMITS, type CallState, EMPTY_CALL_STATE } from "../../lib/june";
import { redactText, screenText } from "../../lib/screen";
import { clientSafe, listClientWork } from "../client-tasks";
import { listClientSafeEntries } from "../status";
import { businessTimeZone } from "../time-zone";
import { ledgerFor, pendingFeedbackOn } from "../memory/ledger";
import { checkJob, type JobView } from "./jobs";
import { missingQuestions } from "./questions";
import type { SessionRow } from "./sessions";

const DAY = 86_400_000;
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
        // A call that dropped as it connected was not a conversation.
        eq(agentSessions.connected, true),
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
        eq(agentSessions.mode, session.mode),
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

export type AgendaItem = {
  id: string;
  kind:
    | "needs_person"
    | "late"
    | "waiting_on_client"
    | "unanswered_email"
    | "client_request"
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

/** A piece of work as the agent's status names it: its name only if it passed the screen. */
export const statusTitle = (d: { type: ClientWorkType; name: string | null }) =>
  spokenTitle({ ...d, name: d.name && screenText(d.name).length === 0 ? d.name : null });

/** The agenda items that ask the client to look at one of these pieces of work. */
export function waitingItemsFor(context: AgentContext, titles: string[]) {
  return context.clientActions
    .filter((action) => titles.some((t) => action === `Look at ${t}` || action.startsWith(`${t}: `)))
    .map((action) => `waiting_on_client:${slug(action)}`);
}

/** Work waiting on the client that they have already given feedback on, still to be read by a person. */
async function answeredWork(db: Db, projectId: string, now: Date) {
  const titles: string[] = [];
  for (const full of await listClientWork(db, projectId, { now })) {
    const d = clientSafe(full);
    if (d.waitingOn === "client" && (await pendingFeedbackOn(db, projectId, full.id)).length > 0) {
      titles.push(statusTitle(d));
    }
  }
  return titles;
}

/** What matters on this call, most pressing first, and whether it has been talked about yet. */
export async function buildAgenda(
  db: Db,
  session: SessionRow,
  context: AgentContext,
  now = new Date(),
): Promise<AgendaItem[]> {
  const covered = new Set((session.callState ?? EMPTY_CALL_STATE).covered);
  const items: Omit<AgendaItem, "covered">[] = [];
  // Records keep their own ID, so an item is the same item however its wording changes.
  const add = (kind: AgendaItem["kind"], about: string, key = about) =>
    items.push({ id: `${kind}:${/^[0-9a-f-]{36}$/.test(key) ? key : slug(key)}`, kind, about });

  if (context.rules.needsPerson) add("needs_person", "Something on the account needs a person: listen, reassure, offer a call from the team", "account");
  for (const d of context.deliverables) {
    if (d.nextMove === "team" && d.overdue) add("late", `${d.title} is running late`, d.title);
  }
  // What they have just given feedback on is with the team now, not waiting on them.
  const answered = new Set(waitingItemsFor(context, await answeredWork(db, session.projectId, now)));
  for (const action of context.clientActions) {
    if (!answered.has(`waiting_on_client:${slug(action)}`)) add("waiting_on_client", action);
  }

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

  // Only what the client asked for on an earlier call and nothing since may have settled.
  const ledger = await ledgerFor(db, {
    clientId: session.clientId,
    projectId: session.projectId,
    audience: "client_safe",
    mode: session.mode,
    exceptSessionId: session.id,
    now,
  });
  for (const request of ledger.openRequests) {
    if (request.status === "open") add("client_request", `They asked on ${request.askedOn}: ${request.about}`, request.id);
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

/** Slow work started earlier on this call that has now finished, taken off the list. */
async function finishedJobs(db: Db, session: SessionRow, state: CallState) {
  const ready: JobView[] = [];
  const still: string[] = [];
  for (const id of state.pendingJobs) {
    const job = await checkJob(db, session.clientId, id).catch(() => null);
    if (!job) continue;
    if (job.state === "queued" || job.state === "running") still.push(id);
    else ready.push(job);
  }
  return { ready, still };
}

/**
 * One topic at a time: marks the one in hand as covered, brings up any slow lookup that
 * has finished (to give before anything new), and gives the next thing that matters.
 */
export async function nextTopic(db: Db, session: SessionRow, context: AgentContext, now = new Date()) {
  const state: CallState = structuredClone(session.callState ?? EMPTY_CALL_STATE);
  if (state.current && !state.covered.includes(state.current)) state.covered.push(state.current);
  const { ready, still } = await finishedJobs(db, session, state);
  state.pendingJobs = still;
  session.callState = state;
  const items = (await buildAgenda(db, session, context, now)).filter((i) => !i.covered);
  const next = items[0] ?? null;
  state.current = next?.id ?? null;
  await db.update(agentSessions).set({ callState: state, updatedAt: now }).where(eq(agentSessions.id, session.id));
  session.callState = state;
  return {
    ...(ready.length ? { readyFirst: ready.map((j) => j.result ?? { error: j.error }) } : {}),
    topic: next ? { id: next.id, about: next.about } : null,
    left: Math.max(items.length - 1, 0),
    stillWorking: still.length,
  };
}
