// How what the ERP holds reads as ours, and what the ERP screens show. No database
// and no network, so every rule here is easy to check.
import {
  type BlockNode,
  type CommentDoc,
  type InlineNode,
  MAX_COMMENT_CHARS,
  MAX_MENTIONS,
} from "./comment-doc";
import { formatDate } from "./dates";
import type { ProjectState } from "./domain";
import { TASK_STAGE_LABELS, TASK_STAGES, type TaskPriority, type TaskStage } from "./task-board";

export type ErpLinkKind = "project" | "card" | "checklist" | "comment" | "file" | "milestone" | "sale";

/** A card as the ERP holds it, in our terms. Null is where it says nothing. */
export type CardView = {
  title: string;
  /** As plain lines in one fixed form (erp-text.ts), so that only a real change is one. */
  description: string | null;
  stage: TaskStage | null;
  priority: TaskPriority | null;
  startDate: string | null;
  dueDate: string | null;
  estimatedHours: number | null;
  ownerId: string | null;
  memberIds: string[];
};

export type ProjectView = {
  state: ProjectState;
  startDate: string | null;
  endDate: string | null;
  pmId: string | null;
  memberIds: string[];
};

/** What a link remembers of the last time the ERP was read. */
export type ErpSynced = {
  view?: CardView | ProjectView;
  checklist?: { title: string; done: boolean };
  /** What we held when last in step: a difference from it is a change made here. */
  ours?: ErpOurCard | ErpOurProject | ErpOurMilestone | { title: string; done: boolean } | string;
  /** A comment or file we wrote there, which we may therefore change or take down. */
  mine?: boolean;
  /** When a comment written there reached us, which is later than when it was written. */
  arrived?: string;
  /** Our files and comments on a card that the ERP would not take. Not tried again. */
  refused?: string[];
  /** An edit of ours was refused as out of date: read it again before trying. */
  stale?: boolean;
  /** For a checklist item: the ERP card it is on. */
  card?: number;
  /** Deleted there, and already said so. */
  gone?: boolean;
  /** Files of a card that could not come across, already mentioned. */
  skipped?: number[];
};

/** A roadmap date we hold, as the ERP's milestone for it. */
export type ErpOurMilestone = { title: string; startDate: string; dueDate: string; status: "in_progress" | "on_hold" | "complete" };

export type ErpSale = {
  id: number;
  type: "front_sale" | "up_sale";
  project_title: string | null;
  sale_date: string | null;
  seller: { id: number; name: string } | null;
  payment_state: "none_approved" | "partly_paid" | "paid";
};

const PAYMENT = { none_approved: "no payment approved yet", partly_paid: "partly paid", paid: "paid" };

/** A sale in a sentence, without amounts. */
export function saleLine(sale: ErpSale) {
  const what = sale.type === "up_sale" ? "up-sale" : "front sale";
  const title = sale.project_title?.trim() ? ` "${sale.project_title.trim()}"` : "";
  const by = sale.seller ? ` by ${sale.seller.name}` : "";
  const on = sale.sale_date ? ` on ${formatDate(sale.sale_date)}` : "";
  return `${what}${title}${by}${on}, ${PAYMENT[sale.payment_state]}`;
}

/** A value we cannot be without: the ERP saying nothing never clears it. */
const REQUIRED = new Set(["title", "stage", "priority", "estimatedHours", "ownerId", "pmId", "state"]);

/**
 * The most recent change wins, one field at a time. Only what the ERP changed
 * since it was last read is looked at. Where we changed the same field later
 * than the ERP did, ours stays. A tie goes to us.
 */
export function decide<F extends string>(
  fields: readonly F[],
  {
    theirs,
    base,
    ours,
    oursAt,
    theirsAt,
  }: {
    theirs: Record<F, unknown>;
    /** Missing for a link made before we kept it. */
    base: Record<F, unknown> | undefined;
    ours: Record<F, unknown>;
    oursAt: (field: F) => Date | undefined;
    theirsAt: (field: F) => Date | undefined;
  },
) {
  const take: F[] = [];
  const keep: F[] = [];
  for (const field of fields) {
    const value = theirs[field] ?? null;
    if (value === null && (REQUIRED.has(field) || !base)) continue;
    if (base && value === (base[field] ?? null)) continue;
    if (value === (ours[field] ?? null)) continue;
    const mine = oursAt(field);
    const their = theirsAt(field);
    if (mine && (!their || mine >= their)) keep.push(field);
    else take.push(field);
  }
  return { take, keep };
}

/** A stage is matched by its name. One we do not know waits in To Do. */
export function stageFromErp(name: string | null | undefined): TaskStage {
  const wanted = name?.trim().toLowerCase();
  return TASK_STAGES.find((stage) => TASK_STAGE_LABELS[stage].toLowerCase() === wanted) ?? "todo";
}

export function priorityFromErp(priority: string | null | undefined): TaskPriority {
  if (priority === "critical") return "urgent";
  return priority === "low" || priority === "high" ? priority : "medium";
}

export const priorityToErp = (priority: TaskPriority) => (priority === "urgent" ? "critical" : priority);

/** The ERP has no Published stage: there it is finished work. */
export const stageToErp = (stage: TaskStage): TaskStage => (stage === "published" ? "completed" : stage);

export const statusToErp = (state: ProjectState) =>
  ({ active: "in_progress", on_hold: "on_hold", completed: "complete", cancelled: "canceled" })[state];

export function stateFromErp(status: string | null | undefined): ProjectState {
  if (status === "on_hold") return "on_hold";
  if (status === "complete") return "completed";
  if (status === "canceled") return "cancelled";
  return "active";
}

/** The portal saves the word "None" for a description nobody wrote. */
export function textFromErp(value: string | null | undefined) {
  const text = value?.trim();
  return text && text !== "None" ? text : null;
}

const MAX_PARAGRAPHS = 200;

/**
 * The ERP's plain text as one of our comments. "@Name" becomes a mention for
 * each person named who also works here. Importing never notifies anyone.
 */
export function commentFromText(text: string, mentioned: { erpName: string; staffId: string; name: string }[]): CommentDoc {
  let lines = text
    .slice(0, MAX_COMMENT_CHARS - 500)
    .split("\n")
    .filter((line) => line.trim() !== "");
  if (lines.length > MAX_PARAGRAPHS) {
    lines = [...lines.slice(0, MAX_PARAGRAPHS - 1), lines.slice(MAX_PARAGRAPHS - 1).join(" ")];
  }
  // Longest first, so that "@Ali Khan" is not read as "@Ali".
  const people = mentioned.slice(0, MAX_MENTIONS).toSorted((a, b) => b.erpName.length - a.erpName.length);
  const content: BlockNode[] = lines.map((line) => {
    let parts: InlineNode[] = [{ type: "text", text: line }];
    for (const person of people) {
      const sought = `@${person.erpName}`;
      parts = parts.flatMap((part): InlineNode[] => {
        if (part.type !== "text") return [part];
        return part.text.split(sought).flatMap((piece, index): InlineNode[] => [
          ...(index > 0 ? [{ type: "mention" as const, attrs: { id: person.staffId, label: person.name } }] : []),
          ...(piece ? [{ type: "text" as const, text: piece }] : []),
        ]);
      });
    }
    return { type: "paragraph", content: parts };
  });
  return { type: "doc", content };
}

export type ErpPersonMatch = {
  erpId: number;
  name: string;
  email: string;
  erpRole: string | null;
  staffName: string | null;
};

export type ErpProjectRow = {
  erpId: number;
  name: string;
  status: string;
  manager: string | null;
  url: string | null;
  /** Our project, once it has been imported. */
  projectId: string | null;
};

/** Whether new ERP projects arrive by themselves, and from which number on. */
export type ErpArrivals = { after: number; by: string | null } | null;

/** What we held for a card when it was last in step with the ERP, in our own terms. */
export type ErpOurCard = {
  title: string;
  description: string | null;
  stage: TaskStage;
  priority: TaskPriority;
  startDate: string | null;
  dueDate: string | null;
  estimatedHours: number;
  ownerId: string;
  memberIds: string[];
  archived: boolean;
};

export type ErpOurProject = { state: ProjectState; startDate: string | null; endDate: string | null; memberIds: string[] };

/** Whether changes made here are sent to the ERP, and since when. */
export type ErpSendingStatus = { since: string } | null;

/** The ERP user the AI writes as. Without a name, the ERP has no such active user. */
export type ErpAiUser = { email: string; name: string | null } | null;

export type ErpSyncStatus = { checkedAt: string | null; error: string | null };

export type ErpSyncResult = {
  /** Projects looked at again. */
  projects: number;
  /** What changed here, one line each. */
  changes: number;
  errors: string[];
  /** Writes made to the ERP. */
  sent: number;
  /** Another round was already running, so this one did nothing. */
  busy?: boolean;
};

export type ErpOverview =
  | { configured: false }
  | {
      configured: true;
      company: string;
      environment: string;
      newProjects: ErpArrivals;
      sending: ErpSendingStatus;
      ai: ErpAiUser;
      sync: ErpSyncStatus;
      projects: ErpProjectRow[];
      people: ErpPersonMatch[];
    };

export type ErpPreview = {
  erpId: number;
  name: string;
  state: ProjectState;
  startDate: string | null;
  endDate: string | null;
  url: string | null;
  projectId: string | null;
  client:
    | { kind: "new"; name: string; email: string | null; phone: string | null }
    | { kind: "existing"; name: string; email: string | null; willClose: boolean }
    /** The ERP has none, so a person has to choose. */
    | { kind: "missing"; choices: { id: string; name: string }[] };
  manager: string | null;
  cards: { erpId: number; title: string; stage: TaskStage; owner: string }[];
  comments: number;
  files: number;
  /** What will not come across, and why. */
  notes: string[];
};

export type ErpImportResult = {
  projectId: string;
  cards: number;
  comments: number;
  files: number;
  notes: string[];
};
