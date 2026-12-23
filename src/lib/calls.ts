// The Calls page: what is live, what is coming and what was said, across every book a person may see.
import type { AgentFlow } from "./agent";

/** Who is on the line for us, by kind of call. */
export const AGENT_NAMES: Record<AgentFlow, string> = {
  welcome_call: "June, welcome agent",
  brief_gathering: "June, brief agent",
  status_update: "June, status agent",
  all_in_one: "June, all-in-one agent",
};

type Of = { projectId: string | null; bookTitle: string | null; clientId: string; clientName: string };

export type LiveCallDto = Of & { sessionId: string; flow: AgentFlow; startedAt: string; canManage: boolean };

export type UpcomingCallDto = Of & {
  id: string;
  flow: AgentFlow;
  state: "queued" | "held";
  earliestAt: string;
  latestAt: string;
  /** The client's own zone. */
  timeZone: string;
  /** The last four digits. */
  phone: string | null;
  reason: string | null;
  approvedBy: string | null;
  /** What would keep it from ringing as things stand. */
  blocker: string | null;
  canManage: boolean;
};

export type CallLogDto = Of & {
  id: string;
  by: "agent" | "team";
  /** Null for a call a person made. */
  flow: AgentFlow | null;
  who: string | null;
  at: string;
  minutes: number | null;
  outcome: string;
  /** It never reached the client. */
  missed: boolean;
  summary: string | null;
  agreed: string[];
  promised: string[];
  open: string[];
  /** The page with the transcript. */
  sessionId: string | null;
};

export type CallsDto = {
  live: LiveCallDto[];
  upcoming: UpcomingCallDto[];
  log: CallLogDto[];
  /** Books this person may schedule a call for. */
  books: { projectId: string; bookTitle: string; clientName: string; hasPhone: boolean }[];
  agents: { flow: AgentFlow; on: boolean }[];
};

/** The number we ring from, and what keeps calls from going out. */
export type CallLineDto = { number: string | null; problems: string[] };
