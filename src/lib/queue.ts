// Everything on My work that is asking for this person now, as one list.
import type { MyWorkDto } from "./domain";

export type QueueItem = {
  key: string;
  kind: "client" | "task" | "concern" | "proposals";
  id: string;
  projectId: string;
  bookTitle: string;
  title: string;
  /** YYYY-MM-DD. */
  dueDate: string | null;
  overdue: boolean;
  dueToday: boolean;
  /** Who has the next move, where that is known. */
  who: string | null;
  /** For a task: whether this person may mark it completed. */
  canFinish: boolean;
};

/** Smaller comes first: concerns, late work, today, voice agent suggestions, then the rest. */
function rank(item: QueueItem) {
  if (item.kind === "concern") return -1;
  if (item.overdue) return 0;
  if (item.dueToday) return 1;
  if (item.kind === "proposals") return 2;
  return 3;
}

export function needsYou({
  concerns,
  proposals,
  attention,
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

  return [...items.values()].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
      a.title.localeCompare(b.title),
  );
}
