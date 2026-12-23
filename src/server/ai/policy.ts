// The gate between what the AI proposes and what happens. Every rule here is code, not a
// prompt: a model can be talked into things by an email, or just be wrong, so nothing it says
// can widen what it is allowed to do. The gate returns one of these answers:
//   execute  every check passed and the kind of action is on "auto"
//   defer    only the moment is wrong (out of hours, too soon, the day's limit): nothing is
//            written down, and a later round tries again
//   queue    a person decides: it waits for them
//   drop     it must not happen at all, even with a person's click
import { and, eq, gte, inArray, isNull, not, or, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  agentProposals,
  agentSessions,
  aiActions,
  callFollowUps,
  clientQuestions,
  clients,
  comments,
  concerns,
  emails,
  handoffs,
  projects,
  scheduledCalls,
  staffUsers,
  tasks,
} from "../../db/schema";
import { CALL_LIMITS, DEFAULT_CALL_HOURS } from "../../lib/ai-calls";
import { type Candidate, ROUTINE_WORK } from "../../lib/ai-assignment";
import { MAX_AI_CARDS_PER_DAY, MAX_AI_COMMENTS_PER_DAY, MAX_DAYS_AHEAD } from "../../lib/ai-progress";
import { AUTOPILOT_LIMITS, type AutopilotKind, type AutopilotMode } from "../../lib/ai-autopilot";
import {
  ANSWERABLE_INTENTS,
  checkOutboundText,
  type SendIntent,
  type InboundClass,
} from "../../lib/ai-outreach";
import { inCallWindow } from "../../lib/contact-window";
import { dateIn } from "../../lib/dates";
import { screenText } from "../../lib/screen";
import {
  businessDaysSince,
  inBusinessHours,
  parseBusinessHours,
} from "../../lib/reminders";
import { callOvertaken } from "../agent/overtaken";
import { callPreference } from "../call-preference";
import { callReadiness } from "../agent/readiness";
import { mayAutoRing, mayRing } from "../agent/sessions";
import { type AgentEnv, requireFlowOn } from "../agent/settings";
import { getDoNotCall } from "../do-not-call";
import { mayAutoEmail } from "../mail";
import { businessTimeZone } from "../time-zone";
import { autonomyFor } from "./autopilot";
import { candidatesFor, staffLoads } from "./staffing";

type Env = Record<string, string | undefined>;

/** How sure the sorting must be before a question is answered without a person. */
export const REPLY_CONFIDENCE = 0.75;

export type Verdict = {
  verdict: "execute" | "defer" | "queue" | "drop";
  /** Why it waits or is refused. Empty when it goes. */
  reasons: string[];
  /** Where it would go, from the client's record. Never from the AI. */
  to: string | null;
  mode: AutopilotMode;
  /** It was done (or left for a person) already, under the same key: nothing more to do. */
  done?: boolean;
};

/** Whether something with this key was already done, or is waiting for a person. */
export async function alreadyActed(db: Db, key: string) {
  const [row] = await db
    .select({ id: aiActions.id })
    .from(aiActions)
    .where(and(eq(aiActions.idempotencyKey, key), inArray(aiActions.decision, ["executed", "queued"])))
    .limit(1);
  return !!row;
}

/**
 * Why the AI should not contact this client by itself right now, or null. Any email in or out,
 * a call that reached them, inside the cooldown; or an email or a call follow-up still waiting
 * to go. Only for what the AI starts itself: never for a reply, or for what they asked for on a call.
 */
export async function recentContact(db: Db, clientId: string, now: Date) {
  const hours = AUTOPILOT_LIMITS.contactCooldownHours;
  const since = new Date(now.getTime() - hours * 3_600_000);
  const books = (await db.select({ id: projects.id }).from(projects).where(eq(projects.clientId, clientId))).map((b) => b.id);
  const theirs = books.length ? or(eq(emails.clientId, clientId), inArray(emails.projectId, books)) : eq(emails.clientId, clientId);
  const [mail] = await db
    .select({ state: emails.state })
    .from(emails)
    .where(
      and(
        theirs,
        inArray(emails.state, ["sent", "received"]),
        not(and(eq(emails.state, "received"), eq(emails.automatic, true))!),
        gte(emails.occurredAt, since),
      ),
    )
    .limit(1);
  if (mail) {
    return `${mail.state === "received" ? "The client emailed us" : "We emailed the client"} in the last ${hours} hours`;
  }
  const [call] = await db
    .select({ id: agentSessions.id })
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.clientId, clientId),
        eq(agentSessions.mode, "phone"),
        eq(agentSessions.connected, true),
        gte(agentSessions.endedAt, since),
      ),
    )
    .limit(1);
  if (call) return `June spoke with the client in the last ${hours} hours`;
  if (books.length) {
    const drafts = await db
      .select({ payload: agentProposals.payload })
      .from(agentProposals)
      .where(and(inArray(agentProposals.projectId, books), eq(agentProposals.status, "pending")));
    if (drafts.some((d) => d.payload.kind === "email_draft")) return "An email to the client is waiting for approval";
  }
  const [followUp] = await db
    .select({ id: callFollowUps.id })
    .from(callFollowUps)
    .innerJoin(agentSessions, eq(agentSessions.id, callFollowUps.sessionId))
    .where(and(eq(agentSessions.clientId, clientId), inArray(callFollowUps.state, ["waiting", "queued"])))
    .limit(1);
  if (followUp) return "An email the client asked for on a call is still to go";
  return null;
}

export type EmailRequest = {
  projectId: string;
  intent: SendIntent;
  /** Why a person must see it whatever the switches say, such as a plan summary. */
  mustWait?: string;
  subject: string;
  body: string;
  /** What the text may say about dates and numbers: the client-safe facts, as text. */
  facts: string;
  /** Links the text may keep because the system put them there. */
  allowedLinks?: string[];
  /** The client's email being answered. Required for a reply. */
  answering?: {
    id: string;
    address: string;
    senderVerified: boolean | null;
    automatic: boolean;
    /** The thread it belongs to, so a conversation cannot go on forever. */
    thread: string;
    classification: InboundClass;
  };
  /** June's rule that a person must deal with this client. */
  needsPerson: boolean;
  /** Asked last, and only if everything else passed: a second model reads the text. */
  rubric: () => Promise<{ ok: boolean; problems: string[] }>;
  /** What must never be done twice, such as "reply:<emailId>". */
  key?: string;
  /** The approved knowledge topics, and the one the writer says it used. */
  knowledge?: { topics: string[]; used: string | null };
  /**
   * Whether an email held back only by its timing may be tried again later (defer) rather than
   * left for a person. Off for a caller that cannot try again.
   */
  mayDefer?: boolean;
  now: Date;
  env?: Env;
};

export const kindFor = (intent: SendIntent): AutopilotKind =>
  intent === "reply" ? "email_reply" : intent === "follow_up" ? "call_follow_up" : "email_nudge";

/** Every kind of email the AI sends, for the daily limit. */
const EMAIL_KINDS: AutopilotKind[] = ["email_nudge", "email_reply", "call_follow_up"];

/**
 * What makes it only the wrong moment for an email: outside the client's business hours, too
 * soon after an earlier automatic email or other contact, or the day's limit reached. Each of
 * these passes by itself, so an email held back for them is tried again, never left waiting.
 */
async function timingWaits(
  db: Db,
  input: { projectId: string; clientId: string; zone: string | null; intent: SendIntent; now: Date; env: Env },
) {
  const { projectId, intent, now, env } = input;
  const waits: string[] = [];
  const zone = input.zone || businessTimeZone();
  if (!inBusinessHours(now, zone, parseBusinessHours(env.BUSINESS_HOURS || undefined))) {
    waits.push("It is outside business hours for the client");
  }
  // A reply, or an email the client asked for on a call, is not held back for being soon after another.
  if (intent !== "reply" && intent !== "follow_up") {
    const [last] = await db
      .select({ at: aiActions.createdAt })
      .from(aiActions)
      .where(
        and(
          eq(aiActions.projectId, projectId),
          eq(aiActions.kind, "email_nudge"),
          eq(aiActions.decision, "executed"),
        ),
      )
      .orderBy(sql`${aiActions.createdAt} desc`)
      .limit(1);
    if (last && businessDaysSince(dateIn(zone, last.at), dateIn(zone, now)) < AUTOPILOT_LIMITS.emailGapBusinessDays) {
      waits.push("An automatic email went about this book too recently");
    }
    // Across every channel: what the AI starts itself waits while the client has just been in touch.
    const contact = await recentContact(db, input.clientId, now);
    if (contact) waits.push(`Too soon after other contact: ${contact}`);
  }
  const [{ today }] = await db
    .select({ today: sql<number>`count(*)::int` })
    .from(aiActions)
    .where(
      and(
        inArray(aiActions.kind, EMAIL_KINDS),
        eq(aiActions.decision, "executed"),
        gte(aiActions.createdAt, new Date(now.getTime() - 24 * 3_600_000)),
      ),
    );
  if (today >= AUTOPILOT_LIMITS.emailsPerDay) waits.push("The daily limit of automatic emails is reached");
  return waits;
}

/**
 * Asked before anything is written: whether an email of this kind, which could go by itself,
 * would only be held back for its timing now. Then nothing is written this round, so the same
 * email is not written again every minute. Empty when it may be written now.
 */
export async function emailDeferral(
  db: Db,
  input: { projectId: string; intent: SendIntent; now: Date; env?: Env },
): Promise<string[]> {
  const env = input.env ?? process.env;
  const [row] = await db
    .select({ state: projects.state, email: clients.email, zone: clients.timeZone, clientId: clients.id })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, input.projectId));
  if (!row || row.state !== "active") return [];
  // Only for one that would go by itself: what a person decides anyway is written for them now.
  const to = row.email?.trim().toLowerCase();
  if (!to || !mayAutoEmail(to, env)) return [];
  if ((await autonomyFor(db, kindFor(input.intent), input.projectId, env)).mode !== "auto") return [];
  return timingWaits(db, { ...input, clientId: row.clientId, zone: row.zone, env });
}

/** Decides what happens to an email the AI wrote. */
export async function gateEmail(db: Db, request: EmailRequest): Promise<Verdict> {
  const { env = process.env, now } = request;
  const kind = kindFor(request.intent);
  const drop = (reasons: string[], to: string | null = null): Verdict => ({
    verdict: "drop",
    reasons,
    to,
    mode: "off",
  });

  const [row] = await db
    .select({
      state: projects.state,
      email: clients.email,
      zone: clients.timeZone,
      clientId: clients.id,
    })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, request.projectId));
  if (!row) return drop(["The book was not found"]);
  if (row.state !== "active") return drop(["The book is not active"]);
  if (request.key && (await alreadyActed(db, request.key))) {
    return { ...drop(["This was already done"]), done: true };
  }

  const autonomy = await autonomyFor(db, kind, request.projectId, env);
  if (autonomy.mode === "off") return drop([autonomy.why ?? "This kind of action is switched off"]);

  // Where it goes is decided here, from the client's record, and nowhere else.
  const to = row.email?.trim().toLowerCase() ?? null;
  if (!to) return drop(["The client has no email address on record"]);

  // Sensitive details never go, even if a person were to click.
  const whole = `${request.subject}\n${request.body}`;
  if (screenText(whole).length > 0) return drop(["The wording reads like sensitive details"], to);

  const a = request.answering;
  if (request.intent === "reply") {
    if (!a) return drop(["A reply needs the email it answers"], to);
    if (a.automatic) return drop(["The email being answered was automatic"], to);
    if (a.address.trim().toLowerCase() !== to) {
      return drop(["The email being answered did not come from the client’s address on record"], to);
    }
  }

  // The wording: for something that would go by itself, a problem stops it. A draft that a
  // person will read anyway may need their eye, and says what to look at.
  const text = checkOutboundText(whole, { facts: request.facts, allowedLinks: request.allowedLinks });
  const simple =
    request.intent !== "reply" ||
    (!!a &&
      ANSWERABLE_INTENTS.includes(a.classification.intent) &&
      a.classification.confidence >= REPLY_CONFIDENCE &&
      !a.classification.upset);
  if (!text.ok && simple) return drop(text.problems.map((p) => `The wording failed: ${p}`), to);

  // From here on, a failure means a person decides rather than nobody.
  const waits: string[] = text.ok ? [] : text.problems.map((p) => `Check the wording: ${p}`);
  if (autonomy.mode !== "auto") waits.push(autonomy.why ?? "This kind of action waits for a person");
  if (request.mustWait) waits.push(request.mustWait);
  if (!mayAutoEmail(to, env)) waits.push("The address is not on EMAIL_ALLOWLIST");
  if (request.needsPerson) waits.push("A person must deal with this client");
  if ((await getDoNotCall(db, row.clientId)).on) waits.push("The client is marked Do not call");
  const [{ open }] = await db
    .select({ open: sql<number>`count(*)::int` })
    .from(concerns)
    .where(and(eq(concerns.projectId, request.projectId), eq(concerns.status, "open")));
  if (open > 0) waits.push("A concern is open on this book");

  if (request.intent === "reply" && a) {
    if (a.senderVerified !== true) waits.push("The sender could not be verified");
    if (!ANSWERABLE_INTENTS.includes(a.classification.intent)) {
      waits.push("It is not a simple question a machine may answer");
    }
    if (a.classification.confidence < REPLY_CONFIDENCE) waits.push("The sorting was not sure enough");
    if (a.classification.upset) waits.push("The client sounds upset");
    // How we work is explained only in words an admin approved.
    if (a.classification.intent === "question_process") {
      const used = request.knowledge?.used ?? null;
      if (!used || !(request.knowledge?.topics ?? []).includes(used)) {
        waits.push("It is a question about how we work that approved knowledge does not cover");
      }
    }
    const [{ sent }] = await db
      .select({ sent: sql<number>`count(*)::int` })
      .from(aiActions)
      .where(
        and(
          eq(aiActions.projectId, request.projectId),
          eq(aiActions.kind, "email_reply"),
          eq(aiActions.decision, "executed"),
          sql`${aiActions.payload}->>'thread' = ${a.thread}`,
        ),
      );
    if (sent >= AUTOPILOT_LIMITS.repliesPerThread) waits.push("This conversation has had its automatic replies");
  }

  // Only the moment is wrong: tried again later, unless a person must see it anyway (then they
  // are told the timing too) or the caller cannot try again.
  const timing = await timingWaits(db, {
    projectId: request.projectId,
    clientId: row.clientId,
    zone: row.zone,
    intent: request.intent,
    now,
    env,
  });
  if (timing.length > 0) {
    if (waits.length === 0 && request.mayDefer !== false) {
      return { verdict: "defer", reasons: timing, to, mode: autonomy.mode };
    }
    waits.push(...timing);
  }

  // The second model reads the text last, and only if nothing has stopped it yet.
  if (waits.length === 0) {
    const check = await request.rubric().catch(() => ({ ok: false, problems: ["The check could not run"] }));
    if (!check.ok) waits.push(`The second check was not satisfied: ${check.problems.join("; ") || "unsafe"}`);
  }

  return waits.length === 0
    ? { verdict: "execute", reasons: [], to, mode: "auto" }
    : { verdict: "queue", reasons: waits, to, mode: autonomy.mode };
}

/** Warnings to the PM and AM are internal, so only the switches decide. */
export async function gateEscalation(db: Db, projectId: string, env: Env = process.env): Promise<Verdict> {
  const autonomy = await autonomyFor(db, "escalation", projectId, env);
  if (autonomy.mode === "off") return { verdict: "drop", reasons: [autonomy.why ?? "Switched off"], to: null, mode: "off" };
  return autonomy.mode === "auto"
    ? { verdict: "execute", reasons: [], to: null, mode: "auto" }
    : { verdict: "queue", reasons: [autonomy.why ?? "Waits for a person"], to: null, mode: autonomy.mode };
}

// ---------------------------------------------------------------------------------------------
// Cards. The AI may add an internal card, and change a card's dates or move it between To do and
// In progress. A date the client was told (the end date on client work) may only move earlier by
// itself; anything else about it waits for a person. Nothing else about a card is the AI's to
// change, and there is no way for it to ask.

/** What every card request may also say: it came from an email whose sender was not verified. */
type CardSource = {
  /** Then nothing changes by itself: a person decides. */
  unverifiedSource?: boolean;
};

export type CardRequest = CardSource &
  (
  | {
      type: "create_card";
      projectId: string;
      title: string;
      description: string;
      dueDate: string | null;
      relatedCardId: string | null;
      now: Date;
      env?: Env;
    }
  | {
      type: "update_card";
      projectId: string;
      cardId: string;
      changes: { startDate?: string | null; dueDate?: string | null; stage?: "todo" | "in_progress" | "revisions" | "completed" };
      now: Date;
      env?: Env;
    }
  | {
      type: "comment_card";
      projectId: string;
      cardId: string;
      parentCommentId?: string | null;
      message: string;
      /** The PM's answer this comment passes on, which the day's limit does not hold back. */
      answerId?: string | null;
      /** The client's email or call it passes on (see clientWordsIn). The limit does not hold that back either. */
      clientWords?: string | null;
      key?: string;
      now: Date;
      env?: Env;
    }
  );

export type CardVerdict = Verdict & {
  card: typeof tasks.$inferSelect | null;
  related: typeof tasks.$inferSelect | null;
  parentCommentId?: string | null;
};

export const COMMENTS_SPENT = "The AI has posted its comments on this book for today";
const OPEN = ["onboarded", "todo", "in_progress", "revisions", "waiting", "ready", "review", "on_hold"] as const;

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A recent answer of the PM's about this book that no comment has passed on yet. */
async function newAnswer(db: Db, projectId: string, answerId: string, now: Date) {
  const [answer] = await db
    .select({ id: clientQuestions.id })
    .from(clientQuestions)
    .innerJoin(projects, eq(projects.clientId, clientQuestions.clientId))
    .where(
      and(
        eq(clientQuestions.id, answerId),
        eq(clientQuestions.outcome, "answered"),
        gte(clientQuestions.closedAt, new Date(now.getTime() - 3 * 24 * 3_600_000)),
        eq(projects.id, projectId),
        or(isNull(clientQuestions.projectId), eq(clientQuestions.projectId, projectId)),
      ),
    );
  if (!answer) return false;
  const [passedOn] = await db
    .select({ id: aiActions.id })
    .from(aiActions)
    .where(and(eq(aiActions.decision, "executed"), sql`${aiActions.payload}->>'answerId' = ${answerId}`))
    .limit(1);
  return !passedOn;
}

/** Whether nothing on this card has passed on that email or call of the client's yet. */
async function newClientWords(db: Db, cardId: string, clientWords: string) {
  const [passedOn] = await db
    .select({ id: aiActions.id })
    .from(aiActions)
    .where(
      and(
        eq(aiActions.decision, "executed"),
        sql`${aiActions.payload}->>'clientWords' = ${clientWords}`,
        sql`${aiActions.payload}->>'cardId' = ${cardId}`,
      ),
    )
    .limit(1);
  return !passedOn;
}

export async function gateCard(db: Db, request: CardRequest): Promise<CardVerdict> {
  const { env = process.env, now, projectId } = request;
  const refuse = (reasons: string[]): CardVerdict => ({ verdict: "drop", reasons, to: null, mode: "off", card: null, related: null });

  const [project] = await db.select({ state: projects.state }).from(projects).where(eq(projects.id, projectId));
  if (!project) return refuse(["The book was not found"]);
  if (project.state !== "active") return refuse(["The book is not active"]);
  const autonomy = await autonomyFor(db, "card_changes", projectId, env);
  if (autonomy.mode === "off") return refuse([autonomy.why ?? "This kind of action is switched off"]);

  const today = dateIn(businessTimeZone(), now);
  const farthest = addDays(today, MAX_DAYS_AHEAD);
  const waits: string[] = [];
  if (autonomy.mode !== "auto") waits.push(autonomy.why ?? "This kind of action waits for a person");
  // Anyone can send an email that looks like the client: one nobody could verify moves nothing by itself.
  if (request.unverifiedSource) waits.push("It follows an email whose sender could not be verified");
  const inRange = (d: string | null | undefined) => d == null || (d >= today && d <= farthest);

  const [recent] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiActions)
    .where(
      and(
        eq(aiActions.projectId, projectId),
        eq(aiActions.kind, "card_changes"),
        eq(aiActions.decision, "executed"),
        gte(aiActions.createdAt, new Date(now.getTime() - 24 * 3_600_000)),
        request.type === "create_card"
          ? sql`${aiActions.payload}->>'type' = 'create_card'`
          : request.type === "comment_card"
            ? // What the client said does not use up the day's comments.
              and(sql`${aiActions.payload}->>'type' = 'comment_card'`, sql`${aiActions.payload}->>'clientWords' is null`)
            : // Only a change to this card counts: a comment on it does not hold a move back.
              and(sql`${aiActions.payload}->>'type' = 'update_card'`, sql`${aiActions.payload}->>'cardId' = ${request.cardId}`),
      ),
    );

  if (request.type === "create_card") {
    if (screenText(`${request.title}\n${request.description}`).length > 0) {
      return refuse(["The card text reads like sensitive details"]);
    }
    if (!inRange(request.dueDate)) return refuse(["The date is in the past or too far ahead"]);
    let related = null;
    if (request.relatedCardId) {
      [related = null] = await db
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, request.relatedCardId),
            eq(tasks.projectId, projectId),
            isNull(tasks.archivedAt),
            inArray(tasks.stage, OPEN),
          ),
        );
      if (!related) return refuse(["The card it is part of was not found on this book"]);
      if (!related.clientType) return refuse(["A card can only be part of a piece of client work"]);
    }
    const [same] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.projectId, projectId),
          isNull(tasks.archivedAt),
          inArray(tasks.stage, OPEN),
          sql`lower(trim(${tasks.title})) = ${request.title.trim().toLowerCase()}`,
        ),
      );
    if (same) return refuse(["A card with that name is already open"]);
    if (recent.n >= MAX_AI_CARDS_PER_DAY) waits.push("The AI has added several cards to this book today");
    return { verdict: waits.length === 0 ? "execute" : "queue", reasons: waits, to: null, mode: autonomy.mode === "auto" ? "auto" : autonomy.mode, card: null, related };
  }

  if (request.type === "comment_card") {
    if (screenText(request.message).length > 0) {
      return refuse(["The comment text reads like sensitive details"]);
    }
    const [card] = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, request.cardId), eq(tasks.projectId, projectId)));
    if (!card) return refuse(["The card was not found on this book"]);
    if (card.archivedAt !== null) return refuse(["The card is archived"]);
    if (!(OPEN as readonly string[]).includes(card.stage)) return refuse(["The card is finished or cancelled"]);
    if (request.key && (await alreadyActed(db, request.key))) {
      return refuse(["This update was already commented on"]);
    }
    let resolvedParentId: string | null = null;
    if (request.parentCommentId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.parentCommentId)) {
      const [parent] = await db
        .select({ id: comments.id, taskId: comments.taskId, parentId: comments.parentId })
        .from(comments)
        .where(eq(comments.id, request.parentCommentId));
      if (parent && parent.taskId === card.id) {
        resolvedParentId = parent.parentId ?? parent.id;
      }
    }
    // Past the day's comments, more are left out rather than left for a person to post.
    if (
      recent.n >= MAX_AI_COMMENTS_PER_DAY &&
      !(request.answerId && (await newAnswer(db, projectId, request.answerId, now))) &&
      !(request.clientWords && (await newClientWords(db, card.id, request.clientWords)))
    ) {
      return refuse([COMMENTS_SPENT]);
    }
    return {
      verdict: waits.length === 0 ? "execute" : "queue",
      reasons: waits,
      to: null,
      mode: autonomy.mode === "auto" ? "auto" : autonomy.mode,
      card,
      related: null,
      parentCommentId: resolvedParentId,
    };
  }

  const [card] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, request.cardId), eq(tasks.projectId, projectId)));
  if (!card) return refuse(["The card was not found on this book"]);
  if (card.archivedAt !== null) return refuse(["The card is archived"]);
  if (!(OPEN as readonly string[]).includes(card.stage)) return refuse(["The card is finished or cancelled"]);
  const { startDate, dueDate, stage } = request.changes;
  const changes = {
    ...(startDate !== undefined && startDate !== card.startDate && { startDate }),
    ...(dueDate !== undefined && dueDate !== card.dueDate && { dueDate }),
    ...(stage !== undefined && stage !== card.stage && { stage }),
  };
  if (Object.keys(changes).length === 0) return refuse(["There is nothing to change"]);
  if (card.clientType && !card.dueDate && (changes.startDate || changes.dueDate)) {
    return refuse(["First dates for client work go in a roadmap the PM approves"]);
  }
  if (changes.stage === "revisions" || changes.stage === "completed") {
    const back = changes.stage === "revisions";
    if (!card.clientType || card.stage !== "waiting") {
      return refuse([`Only client work that is waiting for the client's feedback can go to ${back ? "Revisions" : "Completed"}`]);
    }
    waits.push(back ? "The PM or AM decides when client work goes back for changes" : "The PM or AM decides when client work is finished");
  } else if (changes.stage) {
    if (card.stage !== "onboarded" && card.stage !== "todo" && card.stage !== "in_progress") {
      return refuse(["The AI only moves cards between Project Onboarded, To Do and In Progress"]);
    }
  }
  if (!inRange(changes.startDate) || (changes.dueDate !== undefined && changes.dueDate !== null && changes.dueDate < today)) {
    return refuse(["A date is in the past or too far ahead"]);
  }
  if (!inRange(changes.dueDate)) return refuse(["A date is in the past or too far ahead"]);
  const start = "startDate" in changes ? changes.startDate : card.startDate;
  const end = "dueDate" in changes ? changes.dueDate : card.dueDate;
  if (start && end && end < start) return refuse(["The end date would come before the start"]);

  // What the client was told stays put unless it moves earlier.
  if (card.clientType && "dueDate" in changes) {
    const earlier = !!changes.dueDate && !!card.dueDate && changes.dueDate < card.dueDate;
    if (!earlier) waits.push("This is a date the client was told, and it would move later or change");
  }
  if (recent.n > 0) waits.push("The AI already changed this card today");
  return { verdict: waits.length === 0 ? "execute" : "queue", reasons: waits, to: null, mode: autonomy.mode === "auto" ? "auto" : autonomy.mode, card, related: null };
}

// ---------------------------------------------------------------------------------------------
// Assignment. The AI chooses among people the code has already allowed. A card that has not
// started and is routine work may be handed over by itself; anything else waits for a person.

export type AssignmentRequest = {
  projectId: string;
  cardId: string;
  staffId: string;
  now: Date;
  env?: Env;
};

/** Until the PM accepts the sales handoff it may still go back, so no work is given out. A book without one is not held up. */
export async function handoffOpen(db: Db, projectId: string) {
  const [row] = await db.select({ status: handoffs.status }).from(handoffs).where(eq(handoffs.projectId, projectId));
  return row !== undefined && row.status !== "confirmed";
}

export type AssignmentVerdict = Verdict & {
  card: typeof tasks.$inferSelect | null;
  person: Candidate | null;
  from: { id: string; name: string } | null;
};

export async function gateAssignment(db: Db, request: AssignmentRequest): Promise<AssignmentVerdict> {
  const { env = process.env, now, projectId } = request;
  const refuse = (reasons: string[], card: typeof tasks.$inferSelect | null = null): AssignmentVerdict => ({
    verdict: "drop",
    reasons,
    to: null,
    mode: "off",
    card,
    person: null,
    from: null,
  });

  const [project] = await db.select({ state: projects.state }).from(projects).where(eq(projects.id, projectId));
  if (!project) return refuse(["The book was not found"]);
  if (project.state !== "active") return refuse(["The book is not active"]);
  const autonomy = await autonomyFor(db, "assignment", projectId, env);
  if (autonomy.mode === "off") return refuse([autonomy.why ?? "This kind of action is switched off"]);
  if (await handoffOpen(db, projectId)) return refuse(["The PM has not accepted the sales handoff yet"]);

  const [card] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, request.cardId), eq(tasks.projectId, projectId)));
  if (!card) return refuse(["The card was not found on this book"]);
  if (card.archivedAt !== null) return refuse(["The card is archived"], card);
  if (!card.clientType) return refuse(["The AI only chooses people for client work"]);
  if (!(OPEN as readonly string[]).includes(card.stage)) {
    return refuse(["The card is finished or cancelled"], card);
  }

  // The list is made again here, from the records, so what the AI named is checked against it.
  const today = dateIn(businessTimeZone(), now);
  const loads = await staffLoads(db, today);
  const candidates = await candidatesFor(db, card, loads);
  const person = candidates.find((c) => c.id === request.staffId) ?? null;
  if (!person) return refuse(["That person cannot take this work: wrong department, no room, or not active"], card);
  const [owner] = await db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(eq(staffUsers.id, card.assigneeId));

  const waits: string[] = [];
  if (autonomy.mode !== "auto") waits.push(autonomy.why ?? "This kind of action waits for a person");
  if (card.stage !== "todo" && card.stage !== "onboarded") waits.push("The work has started");
  if (!(ROUTINE_WORK as readonly string[]).includes(card.clientType)) {
    waits.push("This is not routine work, so a person chooses");
  }
  const [recent] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiActions)
    .where(
      and(
        eq(aiActions.projectId, projectId),
        eq(aiActions.kind, "assignment"),
        eq(aiActions.decision, "executed"),
        gte(aiActions.createdAt, new Date(now.getTime() - 7 * 86_400_000)),
        sql`${aiActions.payload}->>'cardId' = ${card.id}`,
      ),
    );
  if (recent.n > 0) waits.push("The AI already gave this card to someone this week");
  return {
    verdict: waits.length === 0 ? "execute" : "queue",
    reasons: waits,
    to: null,
    mode: autonomy.mode === "auto" ? "auto" : autonomy.mode,
    card,
    person,
    from: owner ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// Calls. The AI queues a call; this decides, at the moment it is due, whether it may be placed.
// A call goes by itself only to the number on the client's own record, only if that number is on
// CALL_ALLOWLIST (a blank list allows no one), inside the call hours in the client's zone, and
// only if June's own readiness checks pass. Otherwise it waits, is held for an admin, or stops.

export type CallVerdict = {
  verdict: "place" | "wait" | "hold" | "cancel";
  reasons: string[];
  /** Whether a person should be told, by a card. */
  raise: boolean;
};

/** Readiness checks that mean a person, not June, should be in touch: the call is cancelled. */
const PERSON_SHOULD_CALL = ["Do not call is off", "No Red health or open major concern"] as const;

export async function gateCall(
  db: Db,
  call: typeof scheduledCalls.$inferSelect,
  { now, env = process.env }: { now: Date; env?: Env },
): Promise<CallVerdict> {
  const stop = (reason: string, raise = false): CallVerdict => ({ verdict: "cancel", reasons: [reason], raise });
  if (call.latestAt.getTime() <= now.getTime()) return stop("The time window passed");

  const [row] = await db
    .select({ state: projects.state, phone: clients.phone, zone: clients.timeZone, clientId: clients.id })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, call.projectId));
  if (!row || row.state !== "active") return stop("The book is not active");
  // Overtaken since it was queued: a person rang the client themselves, or what it was for is done.
  const overtaken = await callOvertaken(db, call, row.clientId);
  if (overtaken) return stop(overtaken);

  const approved = !!call.approvedById;
  if (!approved) {
    const autonomy = await autonomyFor(db, "call_queue", call.projectId, env);
    if (autonomy.mode === "off") return stop(autonomy.why ?? "Queueing calls is switched off");
    if (autonomy.mode !== "auto") {
      return { verdict: "hold", reasons: [autonomy.why ?? "Calls wait for a person"], raise: false };
    }
  }
  try {
    await requireFlowOn(db, call.flow, env as AgentEnv);
  } catch (error) {
    return stop(error instanceof Error ? error.message : "That kind of call is switched off");
  }
  const readiness = await callReadiness(db, call.projectId, call.flow);
  if (!readiness.ready) {
    const failed = readiness.checks.filter((c) => !c.ok);
    const why = `Not ready: ${failed.map((c) => c.detail).join("; ")}`;
    // A client who must not be rung by June (Do not call, or a person should call) is not a call to keep.
    if (failed.some((c) => (PERSON_SHOULD_CALL as readonly string[]).includes(c.label))) return stop(why, true);
    // Homework still to do: held, not cancelled, so an admin can release it once staff put it right.
    return { verdict: "hold", reasons: [why], raise: true };
  }
  if (!row.phone) return stop("There is no number on the client’s record", true);
  if (!approved && !mayAutoRing(row.phone, env as AgentEnv)) {
    return { verdict: "hold", reasons: ["The number is not on CALL_ALLOWLIST, so an admin must decide"], raise: false };
  }
  if (approved && !mayRing(row.phone, env as AgentEnv)) {
    return stop("The number is not on CALL_ALLOWLIST, so it cannot be rung");
  }

  // A call a person approved keeps to the company's hours. One the AI queued also keeps to the days
  // and hours the client asked for in the handoff.
  const zone = row.zone || businessTimeZone();
  if (approved) {
    if (!inBusinessHours(now, zone, parseBusinessHours(env.CALL_HOURS || DEFAULT_CALL_HOURS))) {
      return { verdict: "wait", reasons: ["Outside the client’s call hours"], raise: false };
    }
  } else {
    const preference = await callPreference(db, call.projectId, env);
    if (!inCallWindow(now, zone, preference.hours, preference.days)) {
      return {
        verdict: "wait",
        reasons: [preference.asked ? "Outside the days and hours the client asked to be rung" : "Outside the client’s call hours"],
        raise: false,
      };
    }
  }
  if (call.earliestAt.getTime() > now.getTime()) {
    return { verdict: "wait", reasons: ["Not yet"], raise: false };
  }
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const [{ today }] = await db
    .select({ today: sql<number>`count(*)::int` })
    .from(scheduledCalls)
    .where(and(inArray(scheduledCalls.state, ["placed", "done"]), gte(scheduledCalls.placedAt, since)));
  if (!approved && today >= CALL_LIMITS.perDay) {
    return { verdict: "wait", reasons: ["The daily limit of automatic calls is reached"], raise: false };
  }
  const [{ here }] = await db
    .select({ here: sql<number>`count(*)::int` })
    .from(scheduledCalls)
    .where(
      and(
        eq(scheduledCalls.projectId, call.projectId),
        inArray(scheduledCalls.state, ["placed", "done"]),
        gte(scheduledCalls.placedAt, since),
      ),
    );
  if (here > 0) return { verdict: "wait", reasons: ["This client was called in the last day"], raise: false };
  // A call the AI queued itself waits while the client has just been in touch some other way.
  if (!approved) {
    const contact = await recentContact(db, row.clientId, now);
    if (contact) return { verdict: "wait", reasons: [`Too soon after other contact: ${contact}`], raise: false };
  }
  return { verdict: "place", reasons: [], raise: false };
}
