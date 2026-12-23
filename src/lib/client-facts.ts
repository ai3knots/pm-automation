// What the project agent knows about a client: short facts, each with where it came from.
import { DELICATE, noteProblem } from "./ai-memory";
import type { BriefType } from "./intake";
import { screenText } from "./screen";

export const FACT_KINDS = ["promise", "decision", "preference", "deadline", "client_task", "risk", "fact"] as const;
export type FactKind = (typeof FACT_KINDS)[number];

export const FACT_KIND_LABELS: Record<FactKind, string> = {
  promise: "Promise",
  decision: "Decision",
  preference: "Preference",
  deadline: "Deadline",
  client_task: "Client will do",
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
  /** Agreements June is given at the start of a call, newest first. */
  toldToJune: 10,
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

const MONEY = /(?:[$£€₨]|\brs\.?)\s?\d(?:[\d,.]*\d)?|\b\d(?:[\d,.]*\d)?\s?(?:usd|gbp|eur|pkr|dollars?|pounds|euros?|rupees)\b/gi;
const SETTLED: readonly FactKind[] = ["promise", "decision", "deadline", "client_task"];

/**
 * Something settled with the client, as June may say it, or null when she may not. A sum is left
 * out, because prices are for the account manager to say.
 */
export function agreementForJune(kind: FactKind, text: string): string | null {
  if (!SETTLED.includes(kind)) return null;
  // The rest is judged without the sum, or "the agreed price" would itself read as delicate.
  if (DELICATE.test(text.replace(MONEY, ""))) return null;
  const said = text.replace(MONEY, "the agreed price");
  return screenText(said).length === 0 ? said : null;
}

/** Whether June may use this fact at all once a person has confirmed it. */
export const juneMayUse = (kind: FactKind, text: string) =>
  kind === "preference" ? noteProblem(text) === null : agreementForJune(kind, text) !== null;

/** Where a person can read the record behind a fact. */
export function factSourceHref(clientId: string, source: FactSource): string {
  switch (source.kind) {
    case "email":
      return `/clients/${clientId}?tab=history&show=email&item=${source.id}`;
    case "call":
      return `/calls/${encodeURIComponent(source.id)}`;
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
