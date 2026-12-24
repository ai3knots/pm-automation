// How what the ERP holds reads as ours, and what the ERP screens show. No database
// and no network, so every rule here is easy to check.
import {
  type BlockNode,
  type CommentDoc,
  type InlineNode,
  MAX_COMMENT_CHARS,
  MAX_MENTIONS,
} from "./comment-doc";
import type { ProjectState } from "./domain";
import { TASK_STAGE_LABELS, TASK_STAGES, type TaskPriority, type TaskStage } from "./task-board";

export type ErpLinkKind = "project" | "card" | "checklist" | "comment" | "file";

/** A stage is matched by its name. One we do not know waits in To Do. */
export function stageFromErp(name: string | null | undefined): TaskStage {
  const wanted = name?.trim().toLowerCase();
  return TASK_STAGES.find((stage) => TASK_STAGE_LABELS[stage].toLowerCase() === wanted) ?? "todo";
}

export function priorityFromErp(priority: string | null | undefined): TaskPriority {
  if (priority === "critical") return "urgent";
  return priority === "low" || priority === "high" ? priority : "medium";
}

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

export type ErpOverview =
  | { configured: false }
  | {
      configured: true;
      company: string;
      environment: string;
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
