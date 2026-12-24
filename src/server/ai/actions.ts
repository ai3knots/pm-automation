// What the AI's actions do once the gate has let them through. Each is narrow, goes through the
// same services a person's action would, and writes down what it did. The AI never calls these:
// the outreach step does, with the gate's answer in hand.
import { and, eq, inArray, like, notInArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { aiActions, type RecordChange, scheduledCalls, staffUsers, taskMembers, tasks, timelineEntries } from "../../db/schema";
import { isOnAccountTeam, type StaffDto } from "../../lib/domain";
import { isAdmin } from "../../lib/roles";
import type { AutopilotMode } from "../../lib/ai-autopilot";
import { CANCELLED_BY } from "../../lib/ai-calls";
import { AI_FOOTER, type SendIntent } from "../../lib/ai-outreach";
import type { CommentSource } from "../../lib/comment-sources";
import { dateIn } from "../../lib/dates";
import { addSystemProposal, pendingProposal } from "../agent/proposals";
import { addAiComment, deleteComment } from "../comments";
import { AppError } from "../errors";
import { type Mailbox, sendEmail } from "../mail";
import { joinProject } from "../project-access";
import { getProject } from "../projects";
import { recordChange } from "../timeline";
import { addSystemCard, projectPeople } from "../system-cards";
import { businessTimeZone } from "../time-zone";
import { isDuplicate, logAiAction } from "./autopilot";
import { alreadyActed, kindFor } from "./policy";
import type { DescriptionDoc } from "../../lib/comment-doc";

type Env = Record<string, string | undefined>;

const SIGNATURE = "\n\nMarketing & Publishing House";

export type SendRequest = {
  projectId: string;
  to: string;
  subject: string;
  body: string;
  intent: SendIntent;
  rationale: string;
  /** The client's email this answers, and the conversation it belongs to. */
  answering?: { messageId: string; emailId: string; thread: string };
  /** What must never be done twice, such as "reply:<emailId>" or "nudge:<reminderId>". */
  key?: string;
  now: Date;
  env?: Env;
};

/**
 * Sends it from the company mailbox, signed as the AI assistant. The stricter address list
 * applies. With a key, the action is written down before the email goes, so a second attempt
 * with the same key (another round, another process) finds it and sends nothing.
 */
export async function sendAutoEmail(db: Db, mailbox: Mailbox, request: SendRequest) {
  const { projectId, to, subject, intent, answering, now, key } = request;
  const kind = kindFor(intent);
  let claimed: string | null = null;
  if (key) {
    try {
      claimed = await db.transaction((tx) =>
        logAiAction(tx, { projectId, kind, mode: "auto", decision: "executed", summary: `Sending "${subject}" to the client`, reason: request.rationale, key, now }),
      );
    } catch (error) {
      if (isDuplicate(error)) return { sent: false as const, error: "This was already done", duplicate: true };
      throw error;
    }
  }
  try {
    const sent = await sendEmail(
      db,
      mailbox,
      {
        to,
        subject,
        text: `${request.body.trim()}${AI_FOOTER}`,
        projectId,
        inReplyTo: answering?.messageId,
      },
      { env: request.env, now, auto: true },
    );
    const done = {
      summary: `Sent "${subject}" to the client`,
      payload: { emailId: sent.id, intent, answered: answering?.emailId ?? null, thread: answering?.thread ?? null },
    };
    if (claimed) await db.update(aiActions).set(done).where(eq(aiActions.id, claimed));
    else await logAiAction(db, { projectId, kind, mode: "auto", decision: "executed", reason: request.rationale, now, ...done });
    return { sent: true as const, emailId: sent.id };
  } catch (error) {
    const message = error instanceof AppError || error instanceof Error ? error.message : String(error);
    const failed = {
      decision: "failed" as const,
      summary: `Could not send "${subject}" to the client`,
      reason: message.slice(0, 500),
      payload: { intent, answered: answering?.emailId ?? null },
    };
    // A failure frees the key, so a later round may try again.
    if (claimed) await db.update(aiActions).set({ ...failed, idempotencyKey: null }).where(eq(aiActions.id, claimed));
    else await logAiAction(db, { projectId, kind, mode: "auto", now, ...failed });
    return { sent: false as const, error: message };
  }
}

/**
 * Runs the writes of one action together, so none is left half done. With a key, a second
 * action with the same key is refused by the database, and the first one's id is returned.
 */
async function once<T>(db: Db, key: string | undefined, write: (tx: Db) => Promise<T>, existing: () => Promise<T>): Promise<T> {
  try {
    return await db.transaction((tx) => write(tx));
  } catch (error) {
    if (key && isDuplicate(error)) return existing();
    throw error;
  }
}

/** The proposal behind an action that was already queued under this key. */
async function proposalUnder(db: Db, key: string) {
  const [row] = await db.select({ proposalId: aiActions.proposalId }).from(aiActions).where(eq(aiActions.idempotencyKey, key));
  return row?.proposalId ?? null;
}

/** Leaves it for a person, with why it was not sent. */
export async function queueEmail(
  db: Db,
  request: SendRequest & { reasons: string[]; mode: AutopilotMode; blanks?: string[] },
) {
  const { projectId, to, subject, intent, answering, now, key, blanks } = request;
  return once(
    db,
    key,
    async (tx) => {
      const proposalId = await addSystemProposal(
        tx,
        projectId,
        {
          kind: "email_draft",
          to,
          subject,
          text: `${request.body.trim()}${SIGNATURE}`,
          reason: request.reasons.length > 0 ? `Not sent by itself: ${request.reasons.join("; ")}.` : "",
          inReplyTo: answering?.messageId,
          ai: true,
          ...(blanks?.length && { blanks }),
        },
        now,
        { key },
      );
      await logAiAction(tx, {
        projectId,
        kind: kindFor(intent),
        mode: request.mode,
        decision: "queued",
        summary: `Drafted "${subject}" for a person to approve`,
        reason: request.reasons.join("; "),
        payload: { intent, answered: answering?.emailId ?? null, thread: answering?.thread ?? null },
        proposalId,
        key,
        now,
      });
      return proposalId;
    },
    () => proposalUnder(db, key!),
  );
}

export type EscalationRequest = {
  projectId: string;
  to: "pm" | "am" | "both";
  title: string;
  summary: string;
  rationale: string;
  /** What it is about, such as one email, when the title alone does not tell it from another. */
  about?: string;
  now: Date;
};

type Named = Pick<EscalationRequest, "projectId" | "title" | "about">;

/** What names a warning about a book, whatever the day. */
const escalationStem = (request: Named) => {
  const slug = (request.about ?? request.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return `escalation:${request.projectId}:${slug}:`;
};

/** The same warning about the same book is raised once a day at most. */
export function escalationKey(request: Named & { now: Date }) {
  return `${escalationStem(request)}${dateIn(businessTimeZone(), request.now)}`;
}

/** Whether a card for this same warning is still open from an earlier day: then it is not raised again. */
async function stillOpen(db: Db, request: Named) {
  const raised = await db
    .select({ payload: aiActions.payload })
    .from(aiActions)
    .where(
      and(
        eq(aiActions.projectId, request.projectId),
        eq(aiActions.kind, "escalation"),
        eq(aiActions.decision, "executed"),
        like(aiActions.idempotencyKey, `${escalationStem(request)}%`),
      ),
    );
  const ids = raised.map((r) => r.payload?.cardId).filter((id): id is string => typeof id === "string");
  if (ids.length === 0) return false;
  const [open] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(inArray(tasks.id, ids), notInArray(tasks.stage, ["completed", "cancelled"])))
    .limit(1);
  return !!open;
}

/** A card for the PM and/or AM, with the reason. Internal: the client sees nothing. */
export async function raiseEscalation(db: Db, request: EscalationRequest) {
  const { projectId, now } = request;
  const key = escalationKey(request);
  if (await alreadyActed(db, key)) return null;
  if (await stillOpen(db, request)) return null;
  const { pmId, amId, adminId } = await projectPeople(db, projectId);
  const fallback = pmId ?? amId ?? adminId;
  const ownerId = request.to === "am" ? (amId ?? fallback) : (pmId ?? fallback);
  if (!ownerId) {
    await logAiAction(db, {
      projectId,
      kind: "escalation",
      mode: "auto",
      decision: "failed",
      summary: `Nobody to send "${request.title}" to`,
      now,
    });
    return null;
  }
  const memberIds =
    request.to === "both" ? [pmId, amId].filter((id): id is string => !!id) : [];
  const today = dateIn(businessTimeZone(), now);
  return once(
    db,
    key,
    async (tx) => {
      const cardId = await addSystemCard(
        tx,
        {
          projectId,
          title: request.title,
          description: `${request.summary}\n\nRaised by the AI assistant: ${request.rationale}`,
          ownerId,
          memberIds,
          priority: "high",
          dueDate: today,
        },
        now,
      );
      await logAiAction(tx, {
        projectId,
        kind: "escalation",
        mode: "auto",
        decision: "executed",
        summary: `Raised a card: ${request.title}`,
        reason: request.rationale,
        payload: { cardId, to: request.to },
        key,
        now,
      });
      return cardId as string | null;
    },
    async () => null,
  );
}

/** Leaves the warning as a suggested card, when escalation is set to suggest. */
export async function queueEscalation(db: Db, request: EscalationRequest & { reasons: string[]; mode: AutopilotMode }) {
  const key = escalationKey(request);
  const name = `escalation:${request.about ?? request.title}`.slice(0, 120);
  if (await alreadyActed(db, key)) return proposalUnder(db, key);
  // Still waiting from an earlier day, or its card is still open: not suggested or logged again.
  const waiting = await pendingProposal(db, request.projectId, name);
  if (waiting) return waiting;
  if (await stillOpen(db, request)) return null;
  // Without an owner, the card goes to the PM once approved.
  const { amId } = await projectPeople(db, request.projectId);
  const [am] =
    request.to === "am" && amId
      ? await db.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(eq(staffUsers.id, amId))
      : [];
  return once(
    db,
    key,
    async (tx) => {
      const proposalId = await addSystemProposal(
        tx,
        request.projectId,
        {
          kind: "task_suggestion",
          key: name,
          title: request.title.slice(0, 200),
          description: request.summary,
          reason: request.rationale,
          evidence: [],
          priority: "high",
          ...(am && { ownerId: am.id, ownerName: am.name }),
        },
        request.now,
        { key: name },
      );
      await logAiAction(tx, {
        projectId: request.projectId,
        kind: "escalation",
        mode: request.mode,
        decision: "queued",
        summary: `Suggested a card: ${request.title}`,
        reason: request.reasons.join("; "),
        proposalId,
        key,
        now: request.now,
      });
      return proposalId as string | null;
    },
    () => proposalUnder(db, key),
  );
}

/** Something the AI proposed and the gate refused, kept so people can see what was stopped. */
export async function logDropped(
  db: Db,
  input: { projectId: string; kind: string; summary: string; reasons: string[]; now: Date },
) {
  await logAiAction(db, {
    projectId: input.projectId,
    kind: input.kind,
    mode: "off",
    decision: "dropped",
    summary: input.summary,
    reason: input.reasons.join("; "),
    now: input.now,
  });
}

// ---------------------------------------------------------------------------------------------
// Cards. Each of these is reached only after the gate has said yes (or no, for the queue ones).

type Card = typeof tasks.$inferSelect;

export type NewCard = {
  projectId: string;
  title: string;
  description: string;
  priority: "low" | "medium" | "high";
  estimatedHours: number;
  dueDate: string | null;
  related: Card | null;
  ownerId: string;
  rationale: string;
  now: Date;
};

/** An internal card, added by the AI assistant. It can be undone by cancelling it. */
export async function createAiCard(db: Db, card: NewCard) {
  return db.transaction((tx) => createAiCardIn(tx, card));
}

async function createAiCardIn(db: Db, card: NewCard) {
  const id = await addSystemCard(
    db,
    {
      projectId: card.projectId,
      title: card.title,
      description: `${card.description}\n\nAdded by the AI assistant: ${card.rationale}`,
      ownerId: card.ownerId,
      priority: card.priority,
      estimatedHours: Math.max(0.25, Math.round(card.estimatedHours * 4) / 4),
      relatedTaskId: card.related?.id ?? null,
      dueDate: card.dueDate,
      recordedBy: "ai",
    },
    card.now,
  );
  await logAiAction(db, {
    projectId: card.projectId,
    kind: "card_changes",
    mode: "auto",
    decision: "executed",
    summary: `Added a card: ${card.title}`,
    reason: card.rationale,
    payload: { type: "create_card", cardId: id },
    undo: { type: "cancel_card", cardId: id },
    now: card.now,
  });
  return id;
}

export type CardChange = { startDate?: string | null; dueDate?: string | null; stage?: "todo" | "in_progress" | "revisions" | "completed" };

/** Changes dates or the stage, writing the old values into the timeline and the undo. */
export async function updateAiCard(
  db: Db,
  input: { card: Card; changes: CardChange; rationale: string; now: Date },
) {
  await db.transaction((tx) => updateAiCardIn(tx, input));
}

async function updateAiCardIn(db: Db, input: { card: Card; changes: CardChange; rationale: string; now: Date }) {
  const { card, changes, now } = input;
  const before: Record<string, unknown> = {};
  const rows: RecordChange[] = [];
  for (const field of ["startDate", "dueDate", "stage"] as const) {
    if (changes[field] === undefined) continue;
    before[field] = card[field];
    rows.push({ entity: "task", entityId: card.id, field, from: card[field] ?? null, to: changes[field] ?? null });
  }
  await db.update(tasks).set({ ...changes, updatedAt: now }).where(eq(tasks.id, card.id));
  const what = rows.map((r) => `${r.field} ${r.from ?? "none"} to ${r.to ?? "none"}`).join(", ");
  await db.insert(timelineEntries).values({
    projectId: card.projectId,
    taskId: card.id,
    occurredAt: now,
    recordedByType: "ai",
    kind: "record_change",
    summary: `Card "${card.title}" changed by the AI assistant: ${what}`,
    changes: rows,
  });
  await logAiAction(db, {
    projectId: card.projectId,
    kind: "card_changes",
    mode: "auto",
    decision: "executed",
    summary: `Changed "${card.title}": ${what}`,
    reason: input.rationale,
    payload: { type: "update_card", cardId: card.id, changes },
    undo: { type: "restore_card", cardId: card.id, before, after: changes },
    now,
  });
}

/** Leaves a change for a person to approve. */
export async function queueCardChange(
  db: Db,
  input: { card: Card; changes: CardChange; rationale: string; evidence: string[]; reasons: string[]; mode: AutopilotMode; now: Date },
) {
  return db.transaction(async (tx) => {
    const proposalId = await addSystemProposal(
      tx,
      input.card.projectId,
      {
        kind: "card_change",
        taskId: input.card.id,
        work: input.card.title,
        changes: input.changes,
        reason: input.rationale,
        evidence: input.evidence,
      },
      input.now,
      { key: `card:${input.card.id}:${JSON.stringify(input.changes)}`.slice(0, 200) },
    );
    await logAiAction(tx, {
      projectId: input.card.projectId,
      kind: "card_changes",
      mode: input.mode,
      decision: "queued",
      summary: `Suggested a change to "${input.card.title}"`,
      reason: input.reasons.join("; "),
      proposalId,
      now: input.now,
    });
    return proposalId;
  });
}

/** Leaves a new card for a person to approve. */
export async function queueCardSuggestion(
  db: Db,
  input: { projectId: string; title: string; description: string; priority: "low" | "medium" | "high"; rationale: string; evidence: string[]; reasons: string[]; mode: AutopilotMode; now: Date },
) {
  return db.transaction(async (tx) => {
    const proposalId = await addSystemProposal(
      tx,
      input.projectId,
      {
        kind: "task_suggestion",
        key: `progress:${input.title}`.slice(0, 120),
        title: input.title,
        description: input.description,
        reason: input.rationale,
        evidence: input.evidence,
        priority: input.priority,
      },
      input.now,
      { key: `progress:${input.title}`.slice(0, 120) },
    );
    await logAiAction(tx, {
      projectId: input.projectId,
      kind: "card_changes",
      mode: input.mode,
      decision: "queued",
      summary: `Suggested a card: ${input.title}`,
      reason: input.reasons.join("; "),
      proposalId,
      now: input.now,
    });
    return proposalId;
  });
}

/**
 * Takes back something the AI did. Only while the card is as the AI left it, so a person's
 * later work is never overwritten.
 */
export async function undoAiAction(db: Db, actor: StaffDto, actionId: string) {
  const [action] = await db.select().from(aiActions).where(eq(aiActions.id, actionId)).for("update");
  if (!action) throw new AppError(404, "That action was not found");
  if (!action.undo) throw new AppError(409, "That cannot be undone");
  if (action.undoneAt) throw new AppError(409, "That has already been undone");
  if (!action.projectId) throw new AppError(409, "That cannot be undone");
  const project = await getProject(db, action.projectId);
  if (!isAdmin(actor.role) && !isOnAccountTeam(project, actor.id)) {
    throw new AppError(403, "Only the project’s PM or AM, or an admin, can undo this");
  }
  const undo = action.undo as
    | { type: "cancel_card"; cardId: string }
    | { type: "restore_card"; cardId: string; before: CardChange; after: CardChange }
    | { type: "restore_owner"; cardId: string; before: string; after: string }
    | { type: "delete_comment"; cardId: string; commentId: string }
    | { type: "restore_description"; cardId: string; before: { description: string | null; descriptionDoc: DescriptionDoc | null }; afterText: string | null }
    | { type: "cancel_call"; callId: string };
  if (undo.type === "cancel_call") {
    const [call] = await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, undo.callId)).for("update");
    if (!call) throw new AppError(409, "The call is gone");
    if (call.state !== "queued" && call.state !== "held") throw new AppError(409, "That call has already been placed, so it was left alone");
    const when = new Date();
    await db.update(scheduledCalls).set({ state: "cancelled", reason: `${CANCELLED_BY}${actor.name}`, updatedAt: when }).where(eq(scheduledCalls.id, call.id));
    await db.update(aiActions).set({ undoneAt: when, undoneById: actor.id }).where(eq(aiActions.id, action.id));
    return;
  }
  if (undo.type === "delete_comment") {
    const when = new Date();
    try {
      await deleteComment(db, actor, undo.commentId);
    } catch (error) {
      if (!(error instanceof AppError && error.status === 404)) throw error;
    }
    await db.update(aiActions).set({ undoneAt: when, undoneById: actor.id }).where(eq(aiActions.id, action.id));
    return;
  }
  const [card] = await db.select().from(tasks).where(eq(tasks.id, undo.cardId)).for("update");
  if (!card) throw new AppError(409, "The card is gone");
  const now = new Date();
  if (undo.type === "cancel_card") {
    if (card.stage !== "todo" && card.stage !== "onboarded") throw new AppError(409, "Someone has started this card, so it was left alone");
    await db.update(tasks).set({ stage: "cancelled", updatedAt: now }).where(eq(tasks.id, card.id));
    await recordChange(db, actor, card.projectId, `Cancelled "${card.title}", which the AI assistant had added`, undefined, card.id);
  } else if (undo.type === "restore_description") {
    if ((card.description ?? null) !== undo.afterText) throw new AppError(409, "This description has been edited since, so it was left alone");
    await db.update(tasks).set({ ...undo.before, updatedAt: now }).where(eq(tasks.id, card.id));
    await recordChange(db, actor, card.projectId, `Undid the AI assistant’s note in the description of "${card.title}"`, undefined, card.id);
  } else if (undo.type === "restore_owner") {
    if (card.assigneeId !== undo.after) throw new AppError(409, "This card has a different owner now, so it was left alone");
    await db.update(tasks).set({ assigneeId: undo.before, updatedAt: now }).where(eq(tasks.id, card.id));
    await recordChange(db, actor, card.projectId, `Undid the AI assistant’s choice of owner for "${card.title}"`, undefined, card.id);
  } else {
    for (const field of Object.keys(undo.after) as (keyof CardChange)[]) {
      if (card[field] !== (undo.after[field] ?? null)) {
        throw new AppError(409, "This card has changed since, so it was left alone");
      }
    }
    await db.update(tasks).set({ ...undo.before, updatedAt: now }).where(eq(tasks.id, card.id));
    await recordChange(db, actor, card.projectId, `Undid the AI assistant’s change to "${card.title}"`, undefined, card.id);
  }
  await db.update(aiActions).set({ undoneAt: now, undoneById: actor.id }).where(eq(aiActions.id, action.id));
}

// ---------------------------------------------------------------------------------------------
// Assignment.

/** Gives the card to someone, and says so on its timeline for both people to see. */
export async function assignAiCard(
  db: Db,
  input: { card: Card; to: { id: string; name: string }; from: { id: string; name: string } | null; rationale: string; now: Date },
) {
  await db.transaction((tx) => assignAiCardIn(tx, input));
}

async function assignAiCardIn(
  db: Db,
  input: { card: Card; to: { id: string; name: string }; from: { id: string; name: string } | null; rationale: string; now: Date },
) {
  const { card, to, from, now } = input;
  await db.update(tasks).set({ assigneeId: to.id, updatedAt: now }).where(eq(tasks.id, card.id));
  // Someone made the owner is no longer listed as a member too.
  await db.delete(taskMembers).where(and(eq(taskMembers.taskId, card.id), eq(taskMembers.staffId, to.id)));
  await joinProject(db, card.projectId, [to.id]);
  await db.insert(timelineEntries).values({
    projectId: card.projectId,
    taskId: card.id,
    occurredAt: now,
    recordedByType: "ai",
    kind: "record_change",
    summary: `Card "${card.title}" given to ${to.name} by the AI assistant${from ? ` (was ${from.name})` : ""}: ${input.rationale}`,
    changes: [{ entity: "task", entityId: card.id, field: "assigneeId", from: card.assigneeId, to: to.id }],
  });
  await logAiAction(db, {
    projectId: card.projectId,
    kind: "assignment",
    mode: "auto",
    decision: "executed",
    summary: `Gave "${card.title}" to ${to.name}${from ? ` (was ${from.name})` : ""}`,
    reason: input.rationale,
    payload: { type: "assign", cardId: card.id, to: to.id },
    undo: { type: "restore_owner", cardId: card.id, before: card.assigneeId, after: to.id },
    now,
  });
}

/** Leaves the choice for a person. */
export async function queueAssignment(
  db: Db,
  input: { card: Card; to: { id: string; name: string }; rationale: string; evidence: string[]; reasons: string[]; mode: AutopilotMode; now: Date },
) {
  const key = `assign:${input.card.id}:${input.to.id}`;
  // The same choice is already waiting for a person: it is not suggested, or logged, again.
  const waiting = await pendingProposal(db, input.card.projectId, key);
  if (waiting) return waiting;
  return db.transaction(async (tx) => {
    const proposalId = await addSystemProposal(
      tx,
      input.card.projectId,
      {
        kind: "card_change",
        taskId: input.card.id,
        work: input.card.title,
        changes: { ownerId: input.to.id, ownerName: input.to.name },
        reason: input.rationale,
        evidence: input.evidence,
      },
      input.now,
      { key },
    );
    await logAiAction(tx, {
      projectId: input.card.projectId,
      kind: "assignment",
      mode: input.mode,
      decision: "queued",
      summary: `Suggested ${input.to.name} for "${input.card.title}"`,
      reason: input.reasons.join("; "),
      proposalId,
      now: input.now,
    });
    return proposalId;
  });
}

/** Posts a grounded AI comment (with @mentions) on an existing card, with undo support. */
export async function commentAiCard(
  db: Db,
  input: {
    card: Card;
    parentId?: string | null;
    message: string;
    mentionIds: string[];
    sources: CommentSource[];
    rationale: string;
    /** The PM's answer it passes on. */
    answerId?: string | null;
    /** The client's email or call it passes on. */
    clientWords?: string | null;
    key?: string;
    now: Date;
  },
) {
  return once(
    db,
    input.key,
    async (tx) => {
      const created = await addAiComment(tx, {
        projectId: input.card.projectId,
        taskId: input.card.id,
        parentId: input.parentId ?? null,
        message: input.message,
        mentionIds: input.mentionIds,
        sources: input.sources,
        now: input.now,
      });
      if (created.repeated) {
        await logDropped(tx, {
          projectId: input.card.projectId,
          kind: "card_changes",
          summary: `Did not repeat a comment on "${input.card.title}"`,
          reasons: ["Already said on this card"],
          now: input.now,
        });
        return null;
      }
      await logAiAction(tx, {
        projectId: input.card.projectId,
        kind: "card_changes",
        mode: "auto",
        decision: "executed",
        summary: `Commented on "${input.card.title}"`,
        reason: input.rationale,
        payload: {
          type: "comment_card",
          cardId: input.card.id,
          commentId: created.id,
          ...(input.answerId ? { answerId: input.answerId } : {}),
          ...(input.clientWords ? { clientWords: input.clientWords } : {}),
        },
        undo: { type: "delete_comment", cardId: input.card.id, commentId: created.id },
        key: input.key,
        now: input.now,
      });
      return created.id as string | null;
    },
    async () => null,
  );
}

/** Leaves a grounded AI comment on an existing card for approval. */
export async function queueCardComment(
  db: Db,
  input: {
    card: Card;
    parentId?: string | null;
    message: string;
    mentionIds: string[];
    mentionNames: string[];
    sources: CommentSource[];
    rationale: string;
    evidence: string[];
    reasons: string[];
    mode: AutopilotMode;
    key?: string;
    now: Date;
  },
) {
  return once(
    db,
    input.key,
    async (tx) => {
      const proposalId = await addSystemProposal(
        tx,
        input.card.projectId,
        {
          kind: "card_comment",
          key: input.key,
          taskId: input.card.id,
          work: input.card.title,
          parentCommentId: input.parentId ?? null,
          message: input.message,
          mentionIds: input.mentionIds,
          mentionNames: input.mentionNames,
          sources: input.sources,
          reason: input.rationale,
          evidence: input.evidence,
        },
        input.now,
        input.key ? { key: input.key } : {},
      );
      await logAiAction(tx, {
        projectId: input.card.projectId,
        kind: "card_changes",
        mode: input.mode,
        decision: "queued",
        summary: `Suggested a comment on "${input.card.title}"`,
        reason: input.reasons.join("; "),
        proposalId,
        key: input.key,
        now: input.now,
      });
      return proposalId;
    },
    () => proposalUnder(db, input.key!),
  );
}
