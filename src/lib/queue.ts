// Everything on My work that is asking for this person now, as one list. A
// deliverable that is late, waiting for review and over its allowance is one
// row that says all three, not three rows.
import type { MyWorkDto, ReviewQueueItem, RoundSummary } from "./domain";

export type QueueItem = {
  key: string;
  kind: "deliverable" | "task" | "concern" | "proposals";
  id: string;
  projectId: string;
  bookTitle: string;
  title: string;
  /** YYYY-MM-DD. */
  dueDate: string | null;
  overdue: boolean;
  dueToday: boolean;
  review: ReviewQueueItem["state"] | null;
  /** Set when it is past its revision allowance. */
  rounds: RoundSummary | null;
  /** Who has the next move, where that is known. */
  who: string | null;
  /** For a task: whether this person may mark it completed. */
  canFinish: boolean;
};

/** Smaller comes first: concerns, late work, today, reviews, then allowances. */
function rank(item: QueueItem) {
  if (item.kind === "concern") return -1;
  if (item.overdue) return 0;
  if (item.dueToday) return 1;
  if (item.review === "awaiting_review" || item.kind === "proposals") return 2;
  if (item.review === "ready_to_send") return 3;
  return 4;
}

export function needsYou({
  concerns,
  proposals,
  attention,
  reviews,
  overAllowance,
  today,
}: MyWorkDto): QueueItem[] {
  const items = new Map<string, QueueItem>();
  type Basics = Pick<QueueItem, "kind" | "id" | "projectId" | "bookTitle" | "title">;
  const entry = (basics: Basics) => {
    const key = `${basics.kind}:${basics.id}`;
    const found = items.get(key) ?? {
      ...basics,
      key,
      dueDate: null,
      overdue: false,
      dueToday: false,
      review: null,
      rounds: null,
      who: null,
      canFinish: false,
    };
    items.set(key, found);
    return found;
  };
  const dated = (item: QueueItem, dueDate: string | null) => {
    if (!dueDate) return;
    item.dueDate = dueDate;
    item.overdue = dueDate < today;
    item.dueToday = dueDate === today;
  };

  for (const { id, projectId, bookTitle, summary, ownerName } of concerns) {
    entry({ kind: "concern", id, projectId, bookTitle, title: summary }).who = ownerName;
  }
  for (const { projectId, bookTitle, count } of proposals) {
    const title = `${count} voice agent ${count === 1 ? "suggestion" : "suggestions"} to check`;
    entry({ kind: "proposals", id: projectId, projectId, bookTitle, title });
  }
  for (const { kind, id, projectId, bookTitle, title, dueDate, who, canFinish } of attention) {
    const item = entry({ kind, id, projectId, bookTitle, title });
    dated(item, dueDate);
    item.who = who;
    item.canFinish = canFinish;
  }
  for (const { deliverableId: id, projectId, bookTitle, title, state, dueDate } of reviews) {
    const item = entry({ kind: "deliverable", id, projectId, bookTitle, title });
    dated(item, dueDate);
    item.review = state;
  }
  for (const { deliverableId: id, projectId, bookTitle, title, rounds } of overAllowance) {
    entry({ kind: "deliverable", id, projectId, bookTitle, title }).rounds = rounds;
  }

  return [...items.values()].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
      a.title.localeCompare(b.title),
  );
}
