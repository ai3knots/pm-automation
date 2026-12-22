// What the project agent knows about a client: short facts, each with where it came from.
import type { BriefType } from "./intake";

export const FACT_KINDS = ["promise", "decision", "preference", "deadline", "risk", "fact"] as const;
export type FactKind = (typeof FACT_KINDS)[number];

export const FACT_KIND_LABELS: Record<FactKind, string> = {
  promise: "Promise",
  decision: "Decision",
  preference: "Preference",
  deadline: "Deadline",
  risk: "Risk",
  fact: "Fact",
};

export const FACT_LIMITS = {
  text: 240,
  quote: 200,
  /** Facts from one thing that happened. */
  atOnce: 8,
  /** Facts that hold at once for one client. All of them are read in every run. */
  perClient: 100,
} as const;

export const FACT_SOURCES = ["email", "call", "team_note", "comment", "brief", "handoff", "answer", "decision"] as const;

/** Where a fact came from. The label is written by the CRM, never by the AI. */
export type FactSource = {
  kind: (typeof FACT_SOURCES)[number] | "chat";
  /** The record: for a brief or a handoff its book, for the chat its thread. */
  id: string;
  label: string;
  quote?: string;
  projectId?: string;
  taskId?: string;
  briefType?: BriefType;
};

export type FactDto = {
  id: string;
  kind: FactKind;
  text: string;
  bookId: string | null;
  /** When it came about, or was written down if that is not known. */
  on: string;
  sources: FactSource[];
  confirmedBy: string | null;
};

/** Where a person can read the record behind a fact. */
export function factSourceHref(clientId: string, source: FactSource): string {
  switch (source.kind) {
    case "email":
      return `/clients/${clientId}?tab=history&show=email&item=${source.id}`;
    case "call":
      return `/agent-inbox?session=${encodeURIComponent(source.id)}`;
    case "comment":
      return `/projects/${source.projectId}/tasks/${source.taskId}`;
    case "brief":
      return `/projects/${source.projectId}/briefs/${source.briefType}`;
    case "handoff":
      return `/projects/${source.projectId}/handoff`;
    case "team_note":
      return source.projectId ? `/projects/${source.projectId}` : `/clients/${clientId}?tab=details`;
    case "chat":
    case "answer":
    case "decision":
      return `/clients/${clientId}`;
  }
}
