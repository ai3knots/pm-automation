// What the AI's actions do once the gate has let them through. Each is narrow, goes through the
// same services a person's action would, and writes down what it did. The AI never calls these:
// the outreach step does, with the gate's answer in hand.
import type { Db } from "../../db/client";
import type { AutopilotMode } from "../../lib/ai-autopilot";
import { AI_FOOTER, type EmailIntent } from "../../lib/ai-outreach";
import { dateIn } from "../../lib/dates";
import { addSystemProposal } from "../agent/proposals";
import { AppError } from "../errors";
import { type Mailbox, sendEmail } from "../mail";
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
