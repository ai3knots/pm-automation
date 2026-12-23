// One memory of a client, shared by June and the CRM's own AI: every email and call, what
// we said we would do, what the client asked for and whether it has been settled, how
// they like to be reached, and (for staff only) the risks. Built from the record each
// time, never from what a model remembers, so the two agents can never tell a client
// different things. Every line is masked and kept short, newest first.
import { and, desc, eq, gt, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  agentProposals,
  agentSessions,
  aiActions,
  attachments,
  callFollowUps,
  clients,
  concerns,
  emails,
  formResponses,
  projects,
  scheduledCalls,
  comments,
  staffUsers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import type { ProposalPayload } from "../../lib/agent";
import { dateIn } from "../../lib/dates";
import { type FollowUpKind } from "../../lib/june";
import { redactText } from "../../lib/screen";
import { memoriesForJune } from "../agent/memory";
import { ANSWER_CARD, CALLBACK_CARD, FOR_CLIENT, TAKE_OVER_CARD } from "../agent/report";
import { businessTimeZone } from "../time-zone";

const DAY = 86_400_000;

/** How far back each part looks, and how much of it is kept. */
export const LEDGER_LIMITS = {
  days: 45,
  touchpoints: 12,
  commitments: 10,
  openRequests: 6,
  decisions: 8,
  text: 200,
} as const;

/** How long the same follow-up counts as already done. */
export const FOLLOW_UP_REPEAT_DAYS = 14;

export type LedgerAudience = "client_safe" | "staff";

export type Touchpoint = {
  on: string;
  channel: "email_in" | "email_out" | "call" | "message";
  /** Who it was from: the client, a person on the team, the CRM's AI, or June's follow-up. */
  by: "client" | "team" | "ai" | "june";
  about: string;
};

export type Commitment = {
  on: string;
  what: string;
  source: "call" | "follow_up" | "feedback" | "scheduled_call" | "draft";
  /**
   * open: nothing since says it was done. done: it went. followed_up: the team has been
   * in touch since, so it may be done; check before raising it.
   */
  status: "open" | "done" | "followed_up";
};

export type OpenRequest = {
  id: string;
  askedOn: string;
  kind: "question" | "callback" | "handover";
  /** In the client's own terms where we have them, else the card's words. */
  about: string;
  /**
   * open: nothing has happened. may_be_settled: something since may have answered it (a
   * reply, work sent, a form arrived); never raise it as still open. settled: the card is done.
   */
  status: "open" | "may_be_settled" | "settled";
  settledBy?: string;
};

export type Ledger = {
  touchpoints: Touchpoint[];
  commitments: Commitment[];
  openRequests: OpenRequest[];
  preferences: { preferredChannel: string | null; doNotCall: boolean; notes: string[] };
  /** Staff only. */
  risks?: { openConcerns: number; majorConcerns: number };
  /** Staff only: what people did with what the AI and June suggested lately. */
  decisions?: { on: string; kind: string; outcome: "approved" | "rejected" }[];
};

const masked = (text: string) => redactText(text).text.replace(/\s+/g, " ").trim().slice(0, LEDGER_LIMITS.text);
const day = (at: Date) => dateIn(businessTimeZone(), at);

const FOLLOW_UP_WORDS: Record<FollowUpKind, string> = {
  recap: "Email a recap of the call",
  form_link: "Email the link to a form",
  reply_thread: "Email them something to reply to with a file",
  plan_summary: "Email a summary of what their plan includes",
};

/** The client's own wording on a card June made, if any was kept. */
function clientWords(description: string | null) {
  if (!description?.startsWith(FOR_CLIENT)) return null;
  return description.slice(FOR_CLIENT.length).split("\n\n")[0] || null;
}

function requestKind(title: string): OpenRequest["kind"] {
  if (title.startsWith(CALLBACK_CARD)) return "callback";
  if (title.startsWith(TAKE_OVER_CARD)) return "handover";
  return "question";
}

const stripPrefix = (title: string) =>
  [ANSWER_CARD, CALLBACK_CARD, TAKE_OVER_CARD].reduce((t, p) => (t.startsWith(p) ? t.slice(p.length) : t), title);

type Scope = {
  clientId: string;
  /** The book in question. The ledger covers all the client's books; this one's work leads. */
  projectId?: string;
  audience: LedgerAudience;
  /** Calls of the same kind only: test calls never mix with real ones. */
  mode?: "simulated" | "phone";
  /** Leaves this call out, while it is going on. */
  exceptSessionId?: string;
  now?: Date;
};

/** The client's ledger, as the audience may see it. */
export async function ledgerFor(db: Db, scope: Scope): Promise<Ledger> {
  const now = scope.now ?? new Date();
  const since = new Date(now.getTime() - LEDGER_LIMITS.days * DAY);
  const books = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.clientId, scope.clientId), ne(projects.state, "cancelled")));
  const bookIds = books.map((b) => b.id);

  const sessionFilter = and(
    eq(agentSessions.clientId, scope.clientId),
    scope.mode ? eq(agentSessions.mode, scope.mode) : undefined,
    scope.exceptSessionId ? ne(agentSessions.id, scope.exceptSessionId) : undefined,
  );

  // Every email in or out, and who it was from.
  const mail = await db
    .select({ id: emails.id, state: emails.state, subject: emails.subject, at: emails.occurredAt, automatic: emails.automatic })
    .from(emails)
    .where(and(eq(emails.clientId, scope.clientId), gt(emails.occurredAt, since), inArray(emails.state, ["sent", "received"])))
    .orderBy(desc(emails.occurredAt))
    .limit(40);
  const sentIds = mail.filter((m) => m.state === "sent").map((m) => m.id);
  const fromJune = new Set(
    sentIds.length
      ? (
          await db
            .select({ id: callFollowUps.emailId })
            .from(callFollowUps)
            .where(inArray(callFollowUps.emailId, sentIds))
        ).map((r) => r.id)
      : [],
  );
  const fromAi = new Set<string>();
  if (sentIds.length && bookIds.length) {
    const acted = await db
      .select({ payload: aiActions.payload })
      .from(aiActions)
      .where(and(inArray(aiActions.projectId, bookIds), eq(aiActions.decision, "executed"), gt(aiActions.createdAt, since)));
    for (const { payload } of acted) {
      const id = payload?.emailId;
      if (typeof id === "string") fromAi.add(id);
    }
  }
  const touchpoints: Touchpoint[] = mail
    .filter((m) => !(m.state === "received" && m.automatic))
    .map((m) => ({
      at: m.at,
      on: day(m.at),
      channel: m.state === "sent" ? ("email_out" as const) : ("email_in" as const),
      by: m.state === "received" ? "client" : fromJune.has(m.id) ? "june" : fromAi.has(m.id) ? "ai" : "team",
      about: masked(m.subject),
    }));

  // Calls that reached the client, with what they came to.
  const calls = await db
    .select({ id: agentSessions.id, at: agentSessions.endedAt, digest: agentSessions.digest })
    .from(agentSessions)
    .where(and(sessionFilter, eq(agentSessions.connected, true), isNotNull(agentSessions.endedAt), gt(agentSessions.endedAt, since)))
    .orderBy(desc(agentSessions.endedAt))
    .limit(6);
  for (const c of calls) {
    touchpoints.push({
      at: c.at!,
      on: day(c.at!),
      channel: "call",
      by: "june",
      about: masked(c.digest?.summary ?? "A call with June"),
    } as Touchpoint & { at: Date });
  }
  // Calls and messages the team had themselves and reported in a comment. Only that they happened:
  // what was agreed reaches June once a person has confirmed it (agreementsForJune).
  const reported = bookIds.length
    ? await db
        .select({ id: timelineEntries.id, at: timelineEntries.occurredAt, kind: timelineEntries.kind, by: staffUsers.name, corrects: timelineEntries.correctsEntryId })
        .from(aiActions)
        .innerJoin(timelineEntries, sql`${timelineEntries.id}::text = ${aiActions.payload}->>'entryId'`)
        .innerJoin(comments, sql`${comments.id}::text = ${aiActions.payload}->>'commentId'`)
        .innerJoin(staffUsers, eq(comments.authorId, staffUsers.id))
        .where(
          and(
            inArray(aiActions.projectId, bookIds),
            sql`${aiActions.payload}->>'type' = 'log_call'`,
            gt(timelineEntries.occurredAt, since),
          ),
        )
    : [];
  const putRight = new Set(reported.map((r) => r.corrects));
  const talks = reported
    .filter((r) => !putRight.has(r.id))
    .map((r) => ({
      at: r.at,
      on: day(r.at),
      channel: r.kind === "message" ? ("message" as const) : ("call" as const),
      by: "team" as const,
      about: masked(r.kind === "message" ? `Messages with ${r.by}` : `A call with ${r.by}`),
    }));
  touchpoints.push(...talks);
  const ordered = (touchpoints as (Touchpoint & { at: Date })[]).sort((a, b) => b.at.getTime() - a.at.getTime());
  const lastTeamContact = ordered.find((t) => t.channel === "email_out" || talks.some((r) => r.at === t.at))?.at ?? null;

  // Work sent to the client, and forms they filled in: either may answer a request.
  const sentWork = bookIds.length
    ? await db
        .select({ at: attachments.sentToClientAt, taskId: attachments.taskId })
        .from(attachments)
        .innerJoin(tasks, eq(tasks.id, attachments.taskId))
        .where(
          and(
            inArray(tasks.projectId, bookIds),
            isNotNull(attachments.sentToClientAt),
            isNull(attachments.removedAt),
            gt(attachments.sentToClientAt, since),
          ),
        )
    : [];
  const forms = bookIds.length
    ? await db
        .select({ at: formResponses.submittedAt })
        .from(formResponses)
        .where(and(inArray(formResponses.projectId, bookIds), gt(formResponses.submittedAt, since)))
    : [];

  // What we said we would do.
  const commitments: (Commitment & { at: Date })[] = [];
  for (const c of calls) {
    for (const what of c.digest?.weSaidWeWould ?? []) {
      const followed = lastTeamContact !== null && lastTeamContact > c.at!;
      commitments.push({ at: c.at!, on: day(c.at!), what: masked(what), source: "call", status: followed ? "followed_up" : "open" });
    }
  }
  const followUps = await db
    .select({ kind: callFollowUps.kind, detail: callFollowUps.detail, state: callFollowUps.state, at: callFollowUps.createdAt })
    .from(callFollowUps)
    .innerJoin(agentSessions, eq(agentSessions.id, callFollowUps.sessionId))
    .where(and(sessionFilter, gt(callFollowUps.createdAt, since), inArray(callFollowUps.state, ["waiting", "queued", "sent"])))
    .orderBy(desc(callFollowUps.createdAt))
    .limit(10);
  for (const f of followUps) {
    const what = f.detail ? `${FOLLOW_UP_WORDS[f.kind]}: ${f.detail}` : FOLLOW_UP_WORDS[f.kind];
    commitments.push({ at: f.at, on: day(f.at), what: masked(what), source: "follow_up", status: f.state === "sent" ? "done" : "open" });
  }
  if (bookIds.length) {
    const pending = await db
      .select({ payload: agentProposals.payload, at: agentProposals.createdAt })
      .from(agentProposals)
      .where(and(inArray(agentProposals.projectId, bookIds), eq(agentProposals.status, "pending")))
      .orderBy(desc(agentProposals.createdAt))
      .limit(20);
    for (const p of pending) {
      const payload = p.payload as ProposalPayload;
      if (payload.kind === "revision_feedback") {
        commitments.push({
          at: p.at,
          on: day(p.at),
          what: masked(`Feedback on ${payload.work} is with the team to review`),
          source: "feedback",
          status: "open",
        });
      } else if (payload.kind === "email_draft" && scope.audience === "staff") {
        commitments.push({ at: p.at, on: day(p.at), what: masked(`An email waits for approval: ${payload.subject}`), source: "draft", status: "open" });
      }
    }
    const calls = await db
      .select({ at: scheduledCalls.earliestAt, state: scheduledCalls.state, flow: scheduledCalls.flow, queuedAt: scheduledCalls.createdAt })
      .from(scheduledCalls)
      .where(and(inArray(scheduledCalls.projectId, bookIds), inArray(scheduledCalls.state, ["queued", "held"])));
    // A planned call that another call has overtaken since (a person rang them by hand, say) is
    // not announced: it will be cancelled when it comes due.
    const reachedSince = calls.length
      ? await db
          .select({ flow: agentSessions.flow, at: agentSessions.createdAt })
          .from(agentSessions)
          .where(and(eq(agentSessions.clientId, scope.clientId), eq(agentSessions.mode, "phone"), eq(agentSessions.connected, true)))
      : [];
    for (const c of calls) {
      const overtaken = reachedSince.some(
        (s) => s.at > c.queuedAt && (c.flow === "status_update" || s.flow === c.flow || s.flow === "all_in_one"),
      );
      if (overtaken) continue;
      if (scope.audience === "staff" || c.state === "queued") {
        commitments.push({ at: c.at, on: day(c.at), what: "Another call from June is planned", source: "scheduled_call", status: "open" });
      }
    }
  }

  // What the client asked for on a call, and whether it has been settled since.
  const asked = await db
    .select({ id: tasks.id, title: tasks.title, description: tasks.description, stage: tasks.stage, at: tasks.createdAt, updatedAt: tasks.updatedAt })
    .from(tasks)
    .innerJoin(agentSessions, eq(agentSessions.id, tasks.agentSessionId))
    .where(and(sessionFilter, eq(tasks.agentOrigin, "client_request"), ne(tasks.stage, "cancelled"), gt(tasks.createdAt, since)))
    .orderBy(desc(tasks.createdAt))
    .limit(20);
  const openRequests: OpenRequest[] = asked.map((r) => {
    const wording = clientWords(r.description);
    const about = masked(wording ?? stripPrefix(r.title));
    const base = { id: r.id, askedOn: day(r.at), kind: requestKind(r.title), about };
    if (r.stage === "completed") return { ...base, status: "settled" as const, settledBy: "The team finished it" };
    const reply = ordered.find((t) => t.channel === "email_out" && t.at > r.at);
    if (reply) return { ...base, status: "may_be_settled" as const, settledBy: `We emailed them on ${reply.on}` };
    const talk = talks.find((t) => t.at > r.at);
    if (talk) return { ...base, status: "may_be_settled" as const, settledBy: `${talk.about} on ${talk.on}` };
    const work = sentWork.find((w) => w.at! > r.at);
    if (work) return { ...base, status: "may_be_settled" as const, settledBy: `Work was sent to them on ${day(work.at!)}` };
    const form = forms.find((f) => f.at > r.at);
    if (form) return { ...base, status: "may_be_settled" as const, settledBy: `They sent a form on ${day(form.at)}` };
    return { ...base, status: "open" as const };
  });
  const rank = { open: 0, may_be_settled: 1, settled: 2 };

  const [client] = await db
    .select({ channel: clients.preferredChannel, doNotCallAt: clients.doNotCallAt })
    .from(clients)
    .where(eq(clients.id, scope.clientId));

  const ledger: Ledger = {
    touchpoints: ordered.slice(0, LEDGER_LIMITS.touchpoints).map(({ on, channel, by, about }) => ({ on, channel, by, about })),
    commitments: commitments
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .slice(0, LEDGER_LIMITS.commitments)
      .map(({ on, what, source, status }) => ({ on, what, source, status })),
    openRequests: openRequests.sort((a, b) => rank[a.status] - rank[b.status]).slice(0, LEDGER_LIMITS.openRequests),
    preferences: {
      preferredChannel: client?.channel ?? null,
      doNotCall: Boolean(client?.doNotCallAt),
      notes: (await memoriesForJune(db, scope.clientId, now)).map(masked),
    },
  };
  if (scope.audience === "client_safe") return ledger;

  const open = bookIds.length
    ? await db
        .select({ severity: concerns.severity })
        .from(concerns)
        .where(and(inArray(concerns.projectId, bookIds), eq(concerns.status, "open")))
    : [];
  const decided = bookIds.length
    ? await db
        .select({ payload: agentProposals.payload, status: agentProposals.status, at: agentProposals.decidedAt })
        .from(agentProposals)
        .where(
          and(
            inArray(agentProposals.projectId, bookIds),
            // Decided by a person: one the CRM withdrew by itself is no decision.
            inArray(agentProposals.status, ["approved", "rejected"]),
            isNotNull(agentProposals.decidedAt),
            gt(agentProposals.decidedAt, new Date(now.getTime() - 14 * DAY)),
          ),
        )
        .orderBy(desc(agentProposals.decidedAt))
        .limit(LEDGER_LIMITS.decisions)
    : [];
  return {
    ...ledger,
    risks: {
      openConcerns: open.length,
      majorConcerns: open.filter((c) => c.severity === "major").length,
    },
    decisions: decided.map((d) => ({
      on: day(d.at!),
      kind: (d.payload as ProposalPayload).kind,
      outcome: d.status === "approved" ? ("approved" as const) : ("rejected" as const),
    })),
  };
}

/**
 * Whether the same follow-up already went, or is on its way, from a call in the last two
 * weeks. Same kind, and for a form the same form. Returns when, or null.
 */
export async function sameFollowUpLately(
  db: Db,
  { clientId, mode, kind, briefType, exceptSessionId, now = new Date() }: {
    clientId: string;
    mode: "simulated" | "phone";
    kind: FollowUpKind;
    briefType?: string | null;
    exceptSessionId: string;
    now?: Date;
  },
) {
  // A recap is about one call, so every call may have its own.
  if (kind === "recap") return null;
  const rows = await db
    .select({ at: callFollowUps.createdAt, state: callFollowUps.state, briefType: callFollowUps.briefType })
    .from(callFollowUps)
    .innerJoin(agentSessions, eq(agentSessions.id, callFollowUps.sessionId))
    .where(
      and(
        eq(agentSessions.clientId, clientId),
        eq(agentSessions.mode, mode),
        ne(agentSessions.id, exceptSessionId),
        eq(callFollowUps.kind, kind),
        inArray(callFollowUps.state, ["waiting", "queued", "sent"]),
        gt(callFollowUps.createdAt, new Date(now.getTime() - FOLLOW_UP_REPEAT_DAYS * DAY)),
      ),
    )
    .orderBy(desc(callFollowUps.createdAt));
  const same = rows.find((r) => kind !== "form_link" || (r.briefType ?? null) === (briefType ?? null));
  return same ? { on: day(same.at), state: same.state } : null;
}

/** Revision feedback on this piece of work still waiting for the team, from any call. */
export async function pendingFeedbackOn(db: Db, projectId: string, taskId: string) {
  const rows = await db
    .select({ id: agentProposals.id, payload: agentProposals.payload, at: agentProposals.createdAt })
    .from(agentProposals)
    .where(and(eq(agentProposals.projectId, projectId), eq(agentProposals.status, "pending"), isNull(agentProposals.decidedAt)))
    .orderBy(desc(agentProposals.createdAt));
  return rows.flatMap((r) => {
    const p = r.payload as ProposalPayload;
    return p.kind === "revision_feedback" && p.taskId === taskId ? [{ id: r.id, on: day(r.at), feedback: masked(p.feedback) }] : [];
  });
}
