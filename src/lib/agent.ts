// Voice agents: what they may know about a project, which tools each kind of call
// has, and the records staff see about what an agent did. Pure, so screens and
// server agree. Anything not named in AgentContext stays inside.
import type { HealthRating } from "./health";
import type { BriefType } from "./intake";
import type { ScreenReason } from "./screen";

export const AGENT_FLOWS = ["status_update", "brief_gathering", "welcome_call"] as const;
export const AGENT_MODES = ["simulated", "phone"] as const;
export const AGENT_VERIFICATIONS = ["pending", "verified", "failed"] as const;
export const AGENT_CONSENTS = ["not_asked", "granted", "declined"] as const;
export const AGENT_END_REASONS = [
  "completed",
  "handed_over",
  "consent_declined",
  "stopped",
] as const;
export const AGENT_OUTCOMES = ["allowed", "refused"] as const;
export const CONSENT_KINDS = ["ai_calls", "recording", "outbound_ai_calls"] as const;
export const CONSENT_METHODS = ["on_call", "spoken_to_staff", "email", "written"] as const;
export const PROPOSAL_KINDS = [
  "brief_answer",
  "client_correction",
  "project_correction",
  "health_checkpoint",
  "client_update",
] as const;
export const PROPOSAL_STATUSES = ["pending", "approved", "rejected"] as const;
export const HANDOVER_REASONS = [
  "asked_for_person",
  "upset",
  "refund",
  "legal",
  "price",
  "relationship",
  "other",
] as const;
export const AGENT_TOOLS = [
  "record_consent",
  "get_status",
  "log_concern",
  "log_open_question",
  "schedule_callback",
  "transfer_to_human",
  "log_call_note",
  "end_call",
  "get_missing_questions",
  "propose_answer",
  "propose_correction",
  "propose_checkpoint",
  "propose_client_update",
] as const;

export type AgentFlow = (typeof AGENT_FLOWS)[number];
export type AgentMode = (typeof AGENT_MODES)[number];
export type AgentVerification = (typeof AGENT_VERIFICATIONS)[number];
export type AgentConsent = (typeof AGENT_CONSENTS)[number];
export type AgentEndReason = (typeof AGENT_END_REASONS)[number];
export type AgentOutcome = (typeof AGENT_OUTCOMES)[number];
export type ConsentKind = (typeof CONSENT_KINDS)[number];
export type ConsentMethod = (typeof CONSENT_METHODS)[number];
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export type HandoverReason = (typeof HANDOVER_REASONS)[number];
export type AgentToolName = (typeof AGENT_TOOLS)[number];

const EVERY_CALL: AgentToolName[] = [
  "record_consent",
  "get_status",
  "log_concern",
  "log_open_question",
  "schedule_callback",
  "transfer_to_human",
  "log_call_note",
  "end_call",
  "propose_client_update",
];

/** The tools each kind of call has. Anything else is refused. */
export const FLOW_TOOLS: Record<AgentFlow, readonly AgentToolName[]> = {
  status_update: EVERY_CALL,
  brief_gathering: [...EVERY_CALL, "get_missing_questions", "propose_answer"],
  welcome_call: [
    ...EVERY_CALL,
    "get_missing_questions",
    "propose_answer",
    "propose_correction",
    "propose_checkpoint",
  ],
};

export const FLOW_LABELS: Record<AgentFlow, string> = {
  status_update: "Status update",
  brief_gathering: "Brief gathering",
  welcome_call: "Welcome call",
};
/** The same, as a name for many of them. */
export const FLOW_CALLS: Record<AgentFlow, string> = {
  status_update: "Status update calls",
  brief_gathering: "Brief gathering calls",
  welcome_call: "Welcome calls",
};
export const MODE_LABELS: Record<AgentMode, string> = {
  simulated: "Test call",
  phone: "Phone",
};
export const CONSENT_LABELS: Record<AgentConsent, string> = {
  not_asked: "Not asked",
  granted: "Agreed",
  declined: "Declined",
};
export const END_REASON_LABELS: Record<AgentEndReason, string> = {
  completed: "Finished",
  handed_over: "Handed to a person",
  consent_declined: "Consent declined",
  stopped: "Stopped by staff",
};
export const CONSENT_KIND_LABELS: Record<ConsentKind, string> = {
  ai_calls: "Talking with an AI on calls",
  recording: "Having calls recorded",
  outbound_ai_calls: "Being called by an AI",
};
export const CONSENT_METHOD_LABELS: Record<ConsentMethod, string> = {
  on_call: "Answered on a call with the agent",
  spoken_to_staff: "Told a staff member",
  email: "By email",
  written: "In a signed document",
};
export const HANDOVER_LABELS: Record<HandoverReason, string> = {
  asked_for_person: "asked for a person",
  upset: "the client is upset",
  refund: "a refund came up",
  legal: "a legal matter came up",
  price: "a price question",
  relationship: "the relationship needs a person",
  other: "other",
};
export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
};
const TOOL_LABELS: Record<AgentToolName, string> = {
  record_consent: "Recorded the caller’s consent",
  get_status: "Read the project status",
  log_concern: "Raised a concern",
  log_open_question: "Logged an open question",
  schedule_callback: "Asked for a callback",
  transfer_to_human: "Handed the call to a person",
  log_call_note: "Wrote a call note",
  end_call: "Ended the call",
  get_missing_questions: "Looked up the unanswered brief questions",
  propose_answer: "Suggested a brief answer",
  propose_correction: "Suggested a correction",
  propose_checkpoint: "Suggested a health rating",
  propose_client_update: "Suggested a client update",
};
/** Everything that can appear in the record of calls, including what staff did. */
export const EVENT_LABELS: Record<string, string> = {
  ...TOOL_LABELS,
  start_session: "Call started",
  stop_session: "Call stopped",
  delete_transcript: "Transcript deleted",
  flow_switch: "Switch changed",
  unknown: "A tool that does not exist",
};

export type AgentContext = {
  /** The time zone used to decide what is overdue. */
  timeZone: string;
  client: { name: string };
  book: { title: string; genre: string | null };
  team: { projectManager: string | null; accountManager: string | null };
  stage: string;
  state: string;
  /** Current purchases: their names, and only the inclusion lines the business has approved. */
  plans: { name: string; included: string[] }[];
  deliverables: {
    title: string;
    status: string;
    nextMove: "client" | "team" | "nobody";
    /** YYYY-MM-DD. Null means not confirmed: the agent must not name a date. */
    dueDate: string | null;
    overdue: boolean;
    clientNextStep: string | null;
    /** Left out unless sharing round counts is switched on. */
    revisionRounds?: { used: number; allowed: number | null; unlimited: boolean };
  }[];
  recentUpdates: { occurredAt: string; summary: string }[];
  /** Promises from the sale that a PM has cleared for repeating. */
  promises: string[];
  rules: {
    /** Agents never offer or price services. */
    mayOfferServices: false;
    /** Something is wrong in this relationship: a person should take over. */
    handOverToHuman: boolean;
  };
};

/** Text kept from the agent, so staff can fix the wording. */
export type Withheld = { where: string; reasons: ScreenReason[] };

/** For signed-in staff: what the agent would get, and what was held back. */
export type AgentPreview = { context: AgentContext; withheld: Withheld[] };

export type TranscriptLine = { speaker: "agent" | "caller"; text: string };

/** The client details an agent may suggest correcting. */
export const CLIENT_FIELDS = ["name", "email", "phone", "preferredChannel", "timeZone"] as const;
/** The book details an agent may suggest correcting. */
export const PROJECT_FIELDS = ["bookTitle", "genre"] as const;

export type ClientField = (typeof CLIENT_FIELDS)[number];
export type ProjectField = (typeof PROJECT_FIELDS)[number];

export const CORRECTABLE_LABELS: Record<ClientField | ProjectField, string> = {
  name: "client name",
  email: "client email",
  phone: "client phone",
  preferredChannel: "preferred channel",
  timeZone: "client time zone",
  bookTitle: "book title",
  genre: "genre",
};

/** A brief question still to be answered, as an agent is given it. */
export type MissingQuestion = {
  briefType: BriefType;
  brief: string;
  field: string;
  question: string;
  answer: "text" | "number" | "yes or no" | "one of the options" | "any of the options" | "list";
  options?: string[];
  required: boolean;
};

export type AnswerValue = string | number | boolean | string[];

/** A change an agent suggested, as stored until someone decides. */
export type ProposalPayload =
  | { kind: "brief_answer"; briefType: BriefType; field: string; value: AnswerValue }
  | { kind: "client_correction"; field: ClientField; value: string }
  | { kind: "project_correction"; field: ProjectField; value: string }
  | { kind: "health_checkpoint"; rating: HealthRating; reason: string }
  | { kind: "client_update"; summary: string };

/** A change an agent suggested, as a staff member reads it before deciding. */
export type ProposalDto = {
  id: string;
  sessionId: string;
  projectId: string;
  bookTitle: string;
  clientName: string;
  flow: AgentFlow;
  kind: ProposalKind;
  /** What would change. */
  title: string;
  /** What is recorded now. Null: nothing, or not a replacement. */
  current: string | null;
  proposed: string;
  /** Something to look at before approving. */
  caution: string | null;
  status: ProposalStatus;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  /** Whether this person may approve or reject it. */
  canDecide: boolean;
};

export type AgentSessionDto = {
  id: string;
  flow: AgentFlow;
  mode: AgentMode;
  projectId: string;
  bookTitle: string;
  clientName: string;
  startedBy: string | null;
  startedAt: string;
  endedAt: string | null;
  endReason: AgentEndReason | null;
  /** Neither ended nor out of time. */
  live: boolean;
  consent: AgentConsent;
  verification: AgentVerification;
  calls: number;
  refused: number;
  pending: number;
  hasTranscript: boolean;
};

export type AgentEventDto = {
  id: string;
  tool: string;
  outcome: AgentOutcome;
  detail: string | null;
  createdAt: string;
};

export type AgentSessionDetailDto = {
  session: AgentSessionDto;
  events: AgentEventDto[];
  proposals: ProposalDto[];
  transcript: TranscriptLine[] | null;
};

export type FlowSwitchDto = {
  flow: AgentFlow;
  enabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
};

export type AgentInboxDto = {
  /** Whether the server has voice agents switched on at all. */
  serverEnabled: boolean;
  flows: FlowSwitchDto[];
  /** Waiting for approval, oldest first. */
  proposals: ProposalDto[];
  /** Newest first. */
  sessions: AgentSessionDto[];
  /** Changes of the switches, and calls refused before any conversation. Newest first. */
  other: AgentEventDto[];
  timeZone: string;
};

/** Suggestions waiting on one book, for My work. */
export type ProposalAlert = { projectId: string; bookTitle: string; count: number };

export type ConsentEventDto = {
  id: string;
  kind: ConsentKind;
  granted: boolean;
  method: ConsentMethod;
  evidence: string;
  recordedBy: string;
  createdAt: string;
};

export type ClientConsentDto = {
  /** The latest answer of each kind. Null: never recorded. */
  current: { kind: ConsentKind; latest: ConsentEventDto | null }[];
  /** Newest first. */
  history: ConsentEventDto[];
};
