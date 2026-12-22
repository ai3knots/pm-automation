// One client's history: everything on record about them, newest first.
import type { AiActionDto } from "./ai-autopilot";

export const HISTORY_KINDS = ["email", "call", "note", "work", "agent"] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

export const HISTORY_LABELS: Record<HistoryKind, string> = {
  email: "Emails",
  call: "Calls",
  note: "Notes",
  work: "Work",
  agent: "Agent",
};

export type HistoryItem = {
  id: string;
  kind: HistoryKind;
  at: string;
  bookId: string | null;
  title: string;
  /** Who did it. Null when the title already says so. */
  by: string | null;
  body: string | null;
  /** Where the whole record is. */
  href: string | null;
  email?: { inbound: boolean; state: string; address: string; senderVerified: boolean | null; heldBack: string | null };
  /** Set on what the agent did. */
  action?: Pick<AiActionDto, "id" | "undoable" | "undone">;
};

/** `next` is what to ask for to go further back, or null at the start of the record. */
export type HistoryPage = { items: HistoryItem[]; next: string | null };

/** What happened since the last working day, for the top of the chat. */
export type RecentDto = { since: "yesterday" | "Friday"; items: HistoryItem[]; more: number };
