// What the account team sees and does around a book's client: email to and from them,
// the files they sent, and calls a person schedules. Staff only.
import type { CallState } from "./ai-calls";
import type { AgentFlow } from "./agent";
import type { MyWorkDto } from "./domain";

/** Client work that has come back for review, so is ready to go to the client. */
export type InReviewItem = {
  id: string;
  projectId: string;
  bookTitle: string;
  title: string;
  /** Who did the work. */
  who: string | null;
  /** YYYY-MM-DD it went into review, if known. */
  since: string | null;
};

/** My work, with the client work on my books that is in review and ready to send. */
export type MyWorkPageDto = MyWorkDto & { inReview: InReviewItem[] };

/** Who an email from a book's page goes to, and whether this person may send it. */
export type ClientEmailInfo = {
  clientName: string;
  /** The client's address from their record. Null if there is none. */
  to: string | null;
  canSend: boolean;
  /** Whether the address is on the email allowlist. */
  allowed: boolean;
};

/** A sales handoff form that did not become a project, and why. */
export type HeldHandoffDto = {
  id: string;
  clientName: string;
  bookTitle: string;
  /** Null: Google could not vouch for who sent it. */
  submittedBy: string | null;
  submittedAt: string;
  reason: string;
};

/** Mail that came in and could not be matched to a client. */
export type UnmatchedEmailDto = {
  id: string;
  address: string;
  subject: string;
  body: string | null;
  heldBack: string | null;
  occurredAt: string;
  senderVerified: boolean | null;
};

/** A file the client sent us, on email or a form. */
export type ProjectClientFileDto = {
  id: string;
  name: string;
  source: "email" | "form" | "upload";
  receivedAt: string;
  sizeBytes: number | null;
  /** Whether a copy is kept here to open. A Drive file is fetched only when June first reads it. */
  stored: boolean;
};

export type ProjectCallDto = {
  id: string;
  flow: AgentFlow;
  state: CallState;
  earliestAt: string;
  latestAt: string;
  reason: string | null;
  /** Who said yes to placing it, if a person did. */
  approvedBy: string | null;
};

export type ProjectCallsDto = {
  calls: ProjectCallDto[];
  /** Whether this person may schedule, release or cancel calls for the book. */
  canSchedule: boolean;
  /** The client's own time zone, or the business's when theirs is not recorded. */
  timeZone: string;
};
