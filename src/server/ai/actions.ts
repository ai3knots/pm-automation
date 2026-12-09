// What the AI's actions do once the gate has let them through. Each is narrow, goes through the
// same services a person's action would, and writes down what it did. The AI never calls these:
// the outreach step does, with the gate's answer in hand.
import { and, eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { aiActions, type RecordChange, scheduledCalls, taskMembers, tasks, timelineEntries } from "../../db/schema";
import { isOnAccountTeam, type StaffDto } from "../../lib/domain";
import { isAdmin } from "../../lib/roles";
import type { AutopilotMode } from "../../lib/ai-autopilot";
import { AI_FOOTER, type EmailIntent } from "../../lib/ai-outreach";
import { dateIn } from "../../lib/dates";
import { addSystemProposal } from "../agent/proposals";
import { AppError } from "../errors";
import { type Mailbox, sendEmail } from "../mail";
import { joinProject } from "../project-access";
import { getProject } from "../projects";
import { recordChange } from "../timeline";
import { addSystemCard, projectPeople } from "../system-cards";
import { businessTimeZone } from "../time-zone";
import { logAiAction } from "./autopilot";
import { kindFor } from "./policy";

type Env = Record<string, string | undefined>;

const SIGNATURE = "\n\nMarketing & Publishing House";

export type SendRequest = {
  projectId: string;
  to: string;
  subject: string;
  body: string;
  intent: EmailIntent;
  rationale: string;
  /** The client's email this answers, and the conversation it belongs to. */
  answering?: { messageId: string; emailId: string; thread: string };
  now: Date;
  env?: Env;
};

/** Sends it from the company mailbox, signed as the AI assistant. The stricter address list applies. */
export async function sendAutoEmail(db: Db, mailbox: Mailbox, request: SendRequest) {
  const { projectId, to, subject, intent, answering, now } = request;
  const kind = kindFor(intent);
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
    await logAiAction(db, {
      projectId,
      kind,
      mode: "auto",
      decision: "executed",
      summary: `Sent "${subject}" to the client`,
      reason: request.rationale,
      payload: { emailId: sent.id, intent, answered: answering?.emailId ?? null, thread: answering?.thread ?? null },
      now,
    });
    return { sent: true as const, emailId: sent.id };
  } catch (error) {
    const message = error instanceof AppError || error instanceof Error ? error.message : String(error);
    await logAiAction(db, {
      projectId,
      kind,
      mode: "auto",
      decision: "failed",
      summary: `Could not send "${subject}" to the client`,
      reason: message,
      payload: { intent, answered: answering?.emailId ?? null },
      now,
    });
    return { sent: false as const, error: message };
  }
}

/** Leaves it in the Agent inbox for a person, with why it was not sent. */
export async function queueEmail(
  db: Db,
  request: SendRequest & { reasons: string[]; mode: AutopilotMode },
) {
  const { projectId, to, subject, intent, answering, now } = request;
  const proposalId = await addSystemProposal(
    db,
    projectId,
    {
      kind: "email_draft",
      to,
      subject,
      text: `${request.body.trim()}${SIGNATURE}`,
      reason: request.reasons.length > 0 ? `Not sent by itself: ${request.reasons.join("; ")}.` : "",
      inReplyTo: answering?.messageId,
      ai: true,
    },
    now,
  );
  await logAiAction(db, {
    projectId,
    kind: kindFor(intent),
    mode: request.mode,
    decision: "queued",
    summary: `Drafted "${subject}" for a person to approve`,
    reason: request.reasons.join("; "),
    payload: { intent, answered: answering?.emailId ?? null, thread: answering?.thread ?? null },
    proposalId,
    now,
  });
  return proposalId;
}

export type EscalationRequest = {
  projectId: string;
  to: "pm" | "am" | "both";
  title: string;
  summary: string;
  rationale: string;
  now: Date;
};

/** A card for the PM and/or AM, with the reason. Internal: the client sees nothing. */
export async function raiseEscalation(db: Db, request: EscalationRequest) {
  const { projectId, now } = request;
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
  const cardId = await addSystemCard(
    db,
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
  await logAiAction(db, {
    projectId,
    kind: "escalation",
    mode: "auto",
    decision: "executed",
    summary: `Raised a card: ${request.title}`,
    reason: request.rationale,
    payload: { cardId, to: request.to },
    now,
  });
  return cardId;
}

/** Leaves the warning in the Agent inbox as a suggested card, when escalation is set to suggest. */
export async function queueEscalation(db: Db, request: EscalationRequest & { reasons: string[]; mode: AutopilotMode }) {
  const proposalId = await addSystemProposal(
    db,
    request.projectId,
    {
      kind: "task_suggestion",
      key: `escalation:${request.title}`.slice(0, 120),
      title: request.title.slice(0, 200),
      description: request.summary,
      reason: request.rationale,
      evidence: [],
      priority: "high",
    },
    request.now,
  );
  await logAiAction(db, {
    projectId: request.projectId,
    kind: "escalation",
    mode: request.mode,
    decision: "queued",
    summary: `Suggested a card: ${request.title}`,
    reason: request.reasons.join("; "),
    proposalId,
    now: request.now,
  });
  return proposalId;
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

export type CardChange = { startDate?: string | null; dueDate?: string | null; stage?: "todo" | "in_progress" };

/** Changes dates or the stage, writing the old values into the timeline and the undo. */
export async function updateAiCard(
  db: Db,
  input: { card: Card; changes: CardChange; rationale: string; now: Date },
) {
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

/** Leaves a change for a person to approve in the Agent inbox. */
export async function queueCardChange(
  db: Db,
  input: { card: Card; changes: CardChange; rationale: string; evidence: string[]; reasons: string[]; mode: AutopilotMode; now: Date },
) {
  const proposalId = await addSystemProposal(
    db,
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
  );
  await logAiAction(db, {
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
}

/** Leaves a new card for a person to approve in the Agent inbox. */
export async function queueCardSuggestion(
  db: Db,
  input: { projectId: string; title: string; description: string; priority: "low" | "medium" | "high"; rationale: string; evidence: string[]; reasons: string[]; mode: AutopilotMode; now: Date },
) {
  const proposalId = await addSystemProposal(
    db,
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
  );
  await logAiAction(db, {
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
    | { type: "cancel_call"; callId: string };
  if (undo.type === "cancel_call") {
    const [call] = await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, undo.callId)).for("update");
    if (!call) throw new AppError(409, "The call is gone");
    if (call.state !== "queued" && call.state !== "held") throw new AppError(409, "That call has already been placed, so it was left alone");
    const when = new Date();
    await db.update(scheduledCalls).set({ state: "cancelled", reason: `Cancelled by ${actor.name}`, updatedAt: when }).where(eq(scheduledCalls.id, call.id));
    await db.update(aiActions).set({ undoneAt: when, undoneById: actor.id }).where(eq(aiActions.id, action.id));
    return;
  }
  const [card] = await db.select().from(tasks).where(eq(tasks.id, undo.cardId)).for("update");
  if (!card) throw new AppError(409, "The card is gone");
  const now = new Date();
  if (undo.type === "cancel_card") {
    if (card.stage !== "todo") throw new AppError(409, "Someone has started this card, so it was left alone");
    await db.update(tasks).set({ stage: "cancelled", updatedAt: now }).where(eq(tasks.id, card.id));
    await recordChange(db, actor, card.projectId, `Cancelled "${card.title}", which the AI assistant had added`, undefined, card.id);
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

/** Leaves the choice for a person in the Agent inbox. */
export async function queueAssignment(
  db: Db,
  input: { card: Card; to: { id: string; name: string }; rationale: string; evidence: string[]; reasons: string[]; mode: AutopilotMode; now: Date },
) {
  const proposalId = await addSystemProposal(
    db,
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
  );
  await logAiAction(db, {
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
}
