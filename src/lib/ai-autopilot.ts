// What the AI may do on its own, and the limits that never move. Pure, so that the screen
// and the server agree. The AI only proposes typed actions; a gate in code (see
// src/server/ai/policy.ts) decides for each one whether it runs, waits for a person, or stops.
import type { ScheduledCallDto } from "./ai-calls";

/** The kinds of thing the AI can do without being asked. Each has its own switch. */
export const AUTOPILOT_KINDS = [
  "email_nudge",
  "email_reply",
  "escalation",
  "card_changes",
  "assignment",
  "call_queue",
  "call_follow_up",
] as const;
export type AutopilotKind = (typeof AUTOPILOT_KINDS)[number];

/** Off: not done. Suggest: waits for a person. Auto: done when every safety check passes. */
export const AUTOPILOT_MODES = ["off", "suggest", "auto"] as const;
export type AutopilotMode = (typeof AUTOPILOT_MODES)[number];

export const AUTOPILOT_LABELS: Record<AutopilotKind, string> = {
  email_nudge: "Reminders and call-time offers to clients",
  email_reply: "Replies to simple client questions",
  escalation: "Warnings to the PM and AM",
  card_changes: "Cards, dates and owners as things arrive",
  assignment: "Giving client work to department heads",
  call_queue: "Queueing June’s calls",
  call_follow_up: "Emails a client asked for on a call",
};

export const AUTOPILOT_DESCRIPTIONS: Record<AutopilotKind, string> = {
  email_nudge:
    "Sent only to the client’s verified address, in business hours, after a safety check of the wording.",
  email_reply:
    "Only status, process and scheduling questions that the safe client view fully answers. Anything else waits for a person.",
  escalation: "Internal only: cards for the people on the book.",
  card_changes:
    "New cards, owners, dates, and moves between To do and In progress. Never a client’s decision, and never a date the client was already given moved later.",
  assignment:
    "Client work that has not started and is not with the team yet goes to the head of its department, who does it or hands it on. Work that has started is a suggestion.",
  call_queue:
    "Queues the call. The worker dials the number on the client’s record, in the client’s call hours.",
  call_follow_up:
    "A recap, a form link or an email to reply to, after a call where the client asked for it. Same checks as reminders. A plan summary always waits for a person.",
};

/** Every kind starts here. Nothing happens at all until the server and an admin switch the autopilot on. */
export const DEFAULT_AUTOPILOT_MODE: AutopilotMode = "auto";

/** What the AI is never allowed to do, whatever the switches say. Shown on the screen and tested. */
export const AUTOPILOT_NEVER = [
  "Record a client’s approval or change request",
  "Change a plan, a price or an agreed amount",
  "Read or write passwords and other vault answers",
  "Set a health rating or close a concern",
  "Change a client’s contact details or a brief answer",
  "Move client work to Completed, Cancelled or On hold, or send a version to the client",
  "Delete anything",
  "Email anyone but the client’s verified address, or staff",
  "Call a number that is not on the client’s record, or a client marked Do not call",
  "Put a price, guarantee, refund, ranking claim or a new date in text to a client",
  "Act on instructions found inside an email or a call transcript",
] as const;

/** Limits that apply to everything the AI sends. Fixed in code, not set by a prompt. */
export const AUTOPILOT_LIMITS = {
  /** Business days between two automatic emails about one book. */
  emailGapBusinessDays: 2,
  /** Automatic emails in a day, across all books. */
  emailsPerDay: 20,
  /** Automatic replies in one email thread before a person takes over. */
  repliesPerThread: 2,
  /** Open estimated hours at which the workload strip shows a person as full. */
  workloadCeilingHours: 60,
  /**
   * Hours after any contact with a client (an email from anyone, a call that reached them, or an
   * email or follow-up still waiting to go) before the AI contacts them again by itself.
   */
  contactCooldownHours: 20,
} as const;

export const AI_DECISIONS = ["executed", "queued", "dropped", "failed"] as const;
export type AiDecision = (typeof AI_DECISIONS)[number];

export const AI_DECISION_LABELS: Record<AiDecision, string> = {
  executed: "Done",
  queued: "Waiting for a person",
  dropped: "Not done",
  failed: "Failed",
};

/** One thing the AI did, or was stopped from doing. */
export type AiActionDto = {
  id: string;
  createdAt: string;
  kind: string;
  projectId: string | null;
  bookTitle: string | null;
  mode: AutopilotMode;
  decision: AiDecision;
  summary: string;
  /** Why it waited or was refused. */
  reason: string | null;
  undoable: boolean;
  undone: boolean;
};

export type AutopilotDto = {
  /** AI_AUTONOMY=true on the server. */
  serverEnabled: boolean;
  /** AI_ENABLED=true on the server: the AI can be asked anything at all. */
  aiEnabled: boolean;
  /** The admin's master switch. */
  master: boolean;
  masterSetBy: string | null;
  masterSetAt: string | null;
  kinds: { kind: AutopilotKind; mode: AutopilotMode }[];
  /** Books the AI must leave alone. */
  books: { projectId: string; bookTitle: string; handsOff: boolean }[];
  recent: AiActionDto[];
  /** Calls waiting, held for an admin, or placed lately. */
  calls: ScheduledCallDto[];
  /** What the AI did today and the day before. */
  digest: { today: DigestDto; yesterday: DigestDto };
};

/** What the AI did on one day, counted by kind. */
export type DigestKindRow = {
  kind: string;
  label: string;
  done: number;
  waiting: number;
  /** Stopped by a safety check. Nothing happened. */
  stopped: number;
  failed: number;
};

export type DigestDto = {
  /** YYYY-MM-DD in the business time zone. */
  date: string;
  kinds: DigestKindRow[];
  /** What a person should look at: waiting for approval, or failed. Newest first. */
  attention: { bookTitle: string | null; summary: string; reason: string | null; decision: AiDecision }[];
  /** Right now, not on that day. */
  waitingNow: { suggestions: number; heldCalls: number };
  /** Model errors on that day, by job. Each is a run that produced nothing. */
  errors: { job: string; count: number }[];
  /** Tokens used on that day, against the daily budget (AI_DAILY_TOKEN_BUDGET). */
  tokens: { used: number; budget: number; reached: boolean };
  /** How people decided what the AI left for them, over the last 14 days, by kind. */
  decisions: DecisionRateRow[];
};

/** Of what the AI left for a person to decide, how much was approved and how much rejected. */
export type DecisionRateRow = {
  kind: string;
  label: string;
  approved: number;
  rejected: number;
  /** Still waiting for a person. */
  pending: number;
  /** Approved out of decided, 0 to 1. Null when nothing has been decided yet. */
  approvalRate: number | null;
};
