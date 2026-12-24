// Voice agents: what they may know about a project, which tools each kind of call
// has, and the records staff see about what an agent did. Pure, so screens and
// server agree. Anything not named in AgentContext stays inside.
import type { FlagKind, FlagSeverity } from "./ai-analysis";
import type { AutopilotDto } from "./ai-autopilot";
import type { CommentSource } from "./comment-sources";
import type { HealthRating } from "./health";
import type { BriefType } from "./intake";
import type { CallReport, Readiness } from "./call-review";
import type { CallStage } from "./june";
import type { Department } from "./roles";
import type { RoadmapItem } from "./roadmap";
import type { TaskStage } from "./task-board";
import type { ScreenReason } from "./screen";

/** `all_in_one`: one long call that can do the work of the others, and read more. */
export const AGENT_FLOWS = ["status_update", "brief_gathering", "welcome_call", "all_in_one"] as const;
export const AGENT_MODES = ["simulated", "phone"] as const;
export const AGENT_VERIFICATIONS = ["pending", "verified", "failed"] as const;
export const AGENT_END_REASONS = ["completed", "handed_over", "stopped", "voicemail"] as const;
export const AGENT_OUTCOMES = ["allowed", "refused"] as const;
export const PROPOSAL_KINDS = [
  "brief_answer",
  "client_correction",
  "project_correction",
  "health_checkpoint",
  "client_update",
  "revision_feedback",
  "email_draft",
  "scope_flag",
  "task_suggestion",
  "card_change",
  "card_comment",
  "memory_note",
  "roadmap",
] as const;
export const PROPOSAL_STATUSES = ["pending", "approved", "rejected", "expired"] as const;
/** Where a suggestion came from: a call, or the CRM itself. */
export const PROPOSAL_SOURCES = ["call", "system"] as const;
export const HANDOVER_REASONS = [
  "asked_for_person",
  "upset",
  "refund",
  "legal",
  "price",
  "relationship",
  "no_ai",
  "other",
] as const;
export const AGENT_TOOLS = [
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
  "capture_revision_feedback",
  "log_discovery",
  "log_contact_window",
  "flag_do_not_call",
  "log_voicemail",
  "check_job",
  "update_call_state",
  "confirm_identity",
  "get_next_topic",
  "get_history",
  "close_call",
  "list_emails",
  "read_email",
  "list_files",
  "read_file",
  "compare_files",
  "check_forms",
  "read_form_answers",
  "look_up_listing",
  "choose_book",
  "send_follow_up",
  "send_email",
  "send_form_links",
] as const;
/** Who on the team something is for. The PM looks after the work, the AM the relationship. */
export const CONTACTS = ["project_manager", "account_manager"] as const;
export const CALL_VERSIONS = ["full", "short"] as const;
/** How soon the agent says we will try again after leaving a voicemail. */
export const VOICEMAIL_RETRY = "within the next business day";
/** What was learned about an author's goals. */
export const DISCOVERY_TOPICS = [
  "success",
  "series",
  "author_brand",
  "libraries_bookstores",
  "website_social",
  "international",
  "other",
] as const;
/** An answer may be referred to later. An interest is a note for the account manager only. */
export const DISCOVERY_KINDS = ["answer", "interest"] as const;

export type AgentFlow = (typeof AGENT_FLOWS)[number];
export type AgentMode = (typeof AGENT_MODES)[number];
export type AgentVerification = (typeof AGENT_VERIFICATIONS)[number];
export type AgentEndReason = (typeof AGENT_END_REASONS)[number];
export type AgentOutcome = (typeof AGENT_OUTCOMES)[number];
export type Contact = (typeof CONTACTS)[number];
export type DiscoveryTopic = (typeof DISCOVERY_TOPICS)[number];
export type DiscoveryKind = (typeof DISCOVERY_KINDS)[number];
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export type HandoverReason = (typeof HANDOVER_REASONS)[number];
export type AgentToolName = (typeof AGENT_TOOLS)[number];

const EVERY_CALL: AgentToolName[] = [
  "get_status",
  "log_concern",
  "log_open_question",
  "schedule_callback",
  "transfer_to_human",
  "log_call_note",
  "end_call",
  "propose_client_update",
  "propose_correction",
  "capture_revision_feedback",
  "log_discovery",
  "flag_do_not_call",
  "log_voicemail",
];

/** The tools each kind of call has. Anything else is refused. */
export const FLOW_TOOLS: Record<AgentFlow, readonly AgentToolName[]> = {
  status_update: EVERY_CALL,
  brief_gathering: [...EVERY_CALL, "get_missing_questions", "propose_answer"],
  // The welcome call has no use for cover feedback: that is another call's job. It can email the
  // client at once, so what was promised on the phone is in writing before they hang up.
  welcome_call: [
    ...EVERY_CALL.filter((t) => t !== "capture_revision_feedback"),
    "get_missing_questions",
    "propose_answer",
    "propose_checkpoint",
    "send_email",
    "send_form_links",
    "log_contact_window",
  ],
  // The note and the close are one tool here, so they cannot arrive out of order.
  all_in_one: [
    ...EVERY_CALL.filter((t) => t !== "log_call_note" && t !== "end_call"),
    "confirm_identity",
    "get_next_topic",
    "get_history",
    "close_call",
    "get_missing_questions",
    "propose_answer",
    "propose_checkpoint",
    "log_contact_window",
    "check_job",
    "update_call_state",
    "list_emails",
    "read_email",
    "list_files",
    "read_file",
    "compare_files",
    "check_forms",
    "read_form_answers",
    "look_up_listing",
    "choose_book",
    "send_follow_up",
  ],
};

/** Every way out of a call. These work even on a session that is not verified. */
export const WAYS_OUT: readonly AgentToolName[] = [
  "schedule_callback",
  "transfer_to_human",
  "end_call",
  "flag_do_not_call",
  "log_voicemail",
  // Asking is how a call starts: it is what verifies the session.
  "confirm_identity",
];

/**
 * What each stage of an all-in-one call may use, mirroring June's workflow in ElevenLabs. Before
 * the client has said it is them, nothing about the book is given: only the ways out.
 */
export const STAGE_TOOLS: Record<CallStage, readonly AgentToolName[]> = {
  opening: WAYS_OUT,
  conversation: FLOW_TOOLS.all_in_one,
  escalation: FLOW_TOOLS.all_in_one,
  closing: FLOW_TOOLS.all_in_one,
};

/** How long a session's token lasts, and how many tool calls one call may make. */
export const FLOW_LIMITS: Record<AgentFlow, { sessionMinutes: number; maxCalls: number }> = {
  status_update: { sessionMinutes: 30, maxCalls: 100 },
  brief_gathering: { sessionMinutes: 30, maxCalls: 100 },
  welcome_call: { sessionMinutes: 30, maxCalls: 100 },
  all_in_one: { sessionMinutes: 45, maxCalls: 250 },
};

export const FLOW_LABELS: Record<AgentFlow, string> = {
  status_update: "Status update",
  brief_gathering: "Brief gathering",
  welcome_call: "Welcome call",
  all_in_one: "June (all-in-one)",
};
/** The same, as a name for many of them. */
export const FLOW_CALLS: Record<AgentFlow, string> = {
  status_update: "Status update calls",
  brief_gathering: "Brief gathering calls",
  welcome_call: "Welcome calls",
  all_in_one: "All-in-one calls",
};
export const MODE_LABELS: Record<AgentMode, string> = {
  simulated: "Test call",
  phone: "Phone",
};
export const END_REASON_LABELS: Record<AgentEndReason, string> = {
  completed: "Finished",
  handed_over: "Handed to a person",
  stopped: "Stopped by staff",
  voicemail: "Left a voicemail",
};
export const DISCOVERY_TOPIC_LABELS: Record<DiscoveryTopic, string> = {
  success: "What success looks like",
  series: "More books or a series",
  author_brand: "Author brand or this title",
  libraries_bookstores: "Libraries and bookshops",
  website_social: "Website and social media",
  international: "International reach",
  other: "Something else",
};
export const DISCOVERY_KIND_LABELS: Record<DiscoveryKind, string> = {
  answer: "Answer",
  interest: "Interest in a service",
};
export const HANDOVER_LABELS: Record<HandoverReason, string> = {
  asked_for_person: "asked for a person",
  upset: "the client is upset",
  refund: "a refund came up",
  legal: "a legal matter came up",
  price: "a price question",
  relationship: "the relationship needs a person",
  no_ai: "they would rather talk to a person than an AI",
  other: "other",
};
export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  expired: "Withdrawn: the card changed",
};
const TOOL_LABELS: Record<AgentToolName, string> = {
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
  capture_revision_feedback: "Took revision feedback",
  log_discovery: "Noted something about their goals",
  log_contact_window: "Noted the best days, times and language to reach them",
  flag_do_not_call: "Switched on Do not call",
  log_voicemail: "Left a voicemail",
  check_job: "Checked on background work",
  update_call_state: "Noted what was covered",
  confirm_identity: "Checked who answered",
  get_next_topic: "Moved to the next topic",
  get_history: "Looked at earlier calls and emails",
  close_call: "Wrote the call note and closed the call",
  list_emails: "Looked at the client's emails",
  read_email: "Read an email",
  list_files: "Looked at the client's files",
  read_file: "Read a file",
  compare_files: "Compared two files",
  check_forms: "Checked the client's forms",
  read_form_answers: "Read a form's answers",
  look_up_listing: "Checked the book's public listing",
  choose_book: "Moved the call to another of the client's books",
  send_follow_up: "Noted an email to send after the call",
  send_email: "Emailed the client during the call",
  send_form_links: "Emailed the client their form links during the call",
};
/** Everything that can appear in the record of calls, including what staff did. */
export const EVENT_LABELS: Record<string, string> = {
  ...TOOL_LABELS,
  // No longer a tool. Kept so that older calls still read properly.
  record_consent: "Recorded the caller’s consent",
  get_agenda: "Looked at what to cover",
  start_session: "Call started",
  stop_session: "Call stopped",
  save_transcript: "Transcript saved",
  delete_transcript: "Transcript deleted",
  flow_switch: "Switch changed",
  unknown: "A tool that does not exist",
};

export type AgentContext = {
  /** The time zone used to decide what is overdue. */
  timeZone: string;
  /** YYYY-MM-DD in that zone, so that "next March" can be worked out. */
  today: string;
  client: { name: string; preferredChannel: string | null };
  book: {
    title: string;
    genre: string | null;
    /** How far along the manuscript was at the sale, as it is said aloud. */
    manuscriptStatus: string | null;
    /** Where the cover questionnaire stands. Null: none is expected. */
    coverQuestionnaire: string | null;
    /** Where it was agreed the book is published. */
    platforms: string[];
    /** The client's own goal date, not our end date. Left out once it has passed. */
    targetDate: { date: string; reason: string | null; tight: boolean } | null;
  };
  team: { projectManager: string | null; accountManager: string | null };
  /**
   * The brief forms sales marked as sent for this book, and where each stands. A form not listed
   * is not expected, so the agent never asks about it. What each is for is said in plain words.
   */
  forms: {
    form: string;
    status: string;
    purpose: string;
    unlocks: string;
    /** How many questions it has, and how many the client has answered. */
    questions: number;
    answered: number;
    /** Required answers still missing. Zero once everything needed is in. */
    stillNeeded: number;
  }[];
  stage: string;
  state: string;
  /**
   * What was agreed for this book, and what the plan lists that the client did not take. Where a
   * service is on neither list, nobody has agreed it.
   */
  services: { agreed: string[]; notAgreed: string[] };
  /** Current purchases: names, book formats, and only the agreed lines cleared for saying aloud. */
  plans: { name: string; formats: string[]; included: string[] }[];
  /** When the first two things are expected. Null: no date to give. */
  etas: { editorialReview: string | null; coverConcept: string | null };
  /** Our late work first, then what waits on the client, then work in hand. */
  deliverables: {
    title: string;
    status: string;
    nextMove: "client" | "team" | "nobody";
    /** YYYY-MM-DD. Null means not confirmed: the agent must not name a date. */
    dueDate: string | null;
    overdue: boolean;
    clientNextStep: string | null;
  }[];
  /** What is waiting for the client to do. */
  clientActions: string[];
  /** What the client has already told us, so it is not asked again. */
  knownAnswers: { topic: string; answer: string }[];
  /** What a person wrote out that the client hopes for, now or later. */
  hopes: string[];
  /** Worries a person has written out for the agent to raise gently. */
  concernsToRaise: string[];
  recentUpdates: { occurredAt: string; summary: string }[];
  /** Promises from the sale that a PM has cleared for repeating. */
  promises: string[];
  /** Two times to offer when this one is bad. A person confirms. They follow the client's own days and hours. */
  callbackSlots: string[];
  /** What the client asked sales for: when to be rung and in what language. Null: nothing was said. */
  contact: { bestDays: string[] | null; bestHours: string | null; language: string | null };
  /** Things a person approved June remembering about this client from earlier calls. */
  memory: string[];
  /** What the client settled with the team, and a person confirmed. No prices. `with`: who they spoke to, if that is how. */
  agreed: { what: string; on: string; with: string | null }[];
  /** What the client said they would send or do, confirmed by a person. They may have done it since. */
  clientToDo: { what: string; on: string; with: string | null }[];
  rules: {
    /** Agents never offer or price services. */
    mayOfferServices: false;
    /** Something is wrong in this relationship: stop and offer a person. */
    needsPerson: boolean;
  };
};

/** Text kept from the agent, so staff can fix the wording. */
export type Withheld = { where: string; reasons: ScreenReason[] };

/** For signed-in staff: what the agent would get, and what was held back. */
export type AgentPreview = {
  context: AgentContext;
  withheld: Withheld[];
  welcome: Readiness;
  briefs: Readiness;
};

export type TranscriptLine = { speaker: "agent" | "caller"; text: string };

/** The client details an agent may suggest correcting. */
export const CLIENT_FIELDS = ["name", "email", "phone", "preferredChannel", "timeZone"] as const;
/** The book details an agent may suggest correcting. */
export const PROJECT_FIELDS = ["bookTitle", "genre", "clientTargetDate", "clientTargetReason"] as const;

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
  clientTargetDate: "client’s target date",
  clientTargetReason: "reason for the target date",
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
  /** What the question means, in words a person approved. Absent: there is none to give. */
  explanation?: string;
};

export type AnswerValue = string | number | boolean | string[];

/** A change an agent suggested, as stored until someone decides. */
export type ProposalPayload =
  | { kind: "brief_answer"; briefType: BriefType; field: string; value: AnswerValue }
  | { kind: "client_correction"; field: ClientField; value: string }
  | { kind: "project_correction"; field: ProjectField; value: string }
  | { kind: "health_checkpoint"; rating: HealthRating; reason: string }
  | { kind: "client_update"; summary: string }
  | { kind: "revision_feedback"; taskId: string; work: string; feedback: string }
  // An email the CRM drafted. Approving it sends it, from the company mailbox, as the approver.
  // `inReplyTo` keeps an answer in the client's thread. `ai` marks a draft the AI assistant wrote.
  | {
      kind: "email_draft";
      to: string;
      subject: string;
      text: string;
      reason: string;
      inReplyTo?: string;
      ai?: boolean;
      /** Gaps such as "[price]" that a person must fill in. It cannot be sent while one is left. */
      blanks?: string[];
    }
  // What the AI noticed in the handoff and briefs. `key` names the point, so a dismissed one
  // is not made again. Approving either adds an internal card; nothing the client sees changes.
  | {
      kind: "scope_flag";
      key: string;
      flagKind: FlagKind;
      title: string;
      detail: string;
      evidence: string[];
      severity: FlagSeverity;
    }
  | {
      kind: "task_suggestion";
      key: string;
      title: string;
      description: string;
      reason: string;
      evidence: string[];
      priority: FlagSeverity;
      /** Set on new work for the production team: whose department, who gets the card, and by when. */
      department?: Department;
      ownerId?: string;
      /** Only for reading. */
      ownerName?: string;
      dueDate?: string;
    }
  // A change to a card's dates or stage that the AI assistant may not make by itself, such as
  // moving a date the client was told. Approving makes it, as the approver.
  | {
      kind: "card_change";
      taskId: string;
      work: string;
      changes: {
        startDate?: string | null;
        dueDate?: string | null;
        stage?: TaskStage;
        /** A new owner, chosen from the right department. `ownerName` is only for reading. */
        ownerId?: string;
        ownerName?: string;
      };
      reason: string;
      evidence: string[];
    }
  // A grounded comment (and @mentions) on an existing card that waited for human approval.
  | {
      kind: "card_comment";
      key?: string;
      taskId: string;
      work: string;
      parentCommentId?: string | null;
      message: string;
      mentionIds: string[];
      mentionNames: string[];
      sources: CommentSource[];
      reason: string;
      evidence: string[];
    }
  // Something worth remembering about the client between calls. Once approved, June is given
  // the note on later calls. `evidence` says where in the call it came from.
  | { kind: "memory_note"; note: string; evidence: string }
  // Dates for the client work, worked out from the usual times once its forms are in.
  // Approving sets them all together.
  | {
      kind: "roadmap";
      key: string;
      items: RoadmapItem[];
      waiting: { work: string; why: string }[];
      fit: string;
      late: boolean;
      evidence: string[];
    };

/** A part of a suggestion a person may change before approving it. */
export type ProposalEdit = { key: string; label: string; value: string; type: "line" | "text" | "date"; max: number };

/** A change an agent suggested, as a staff member reads it before deciding. */
export type ProposalDto = {
  id: string;
  /** Null for a suggestion the CRM made, not a call. */
  sessionId: string | null;
  projectId: string;
  bookTitle: string;
  clientName: string;
  flow: AgentFlow | null;
  kind: ProposalKind;
  /** Set on an email the AI assistant wrote. */
  ai?: boolean;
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
  /** What may be changed before approving. Only while it waits. */
  editable?: ProposalEdit[];
  /** Why it was rejected. */
  reason?: string;
  /** Whether a person changed it before approving. */
  edited?: boolean;
  /** Grounded source references (call transcript, email, brief, handoff) backing this suggestion. */
  sources?: CommentSource[];
  /** Target card on the project, when the suggestion acts on an existing card. */
  targetTaskId?: string | null;
};

export type AgentSessionDto = {
  id: string;
  flow: AgentFlow;
  mode: AgentMode;
  projectId: string;
  bookTitle: string;
  clientId: string;
  clientName: string;
  startedBy: string | null;
  startedAt: string;
  endedAt: string | null;
  endReason: AgentEndReason | null;
  /** Neither ended nor out of time. */
  live: boolean;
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
  /** Made when a welcome call ends. */
  report: CallReport | null;
};

export type FlowSwitchDto = {
  flow: AgentFlow;
  enabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
};

/** What an admin sees of the AI and June, in Settings. */
export type AgentConsoleDto = {
  /** Whether the server has voice agents switched on at all. */
  serverEnabled: boolean;
  flows: FlowSwitchDto[];
  /** Newest first. */
  sessions: AgentSessionDto[];
  /** What the AI may do on its own, and what it has done. */
  autopilot: AutopilotDto;
  /** Changes of the switches, and calls refused before any conversation. Newest first. */
  other: AgentEventDto[];
};

export type DoNotCallDto = {
  on: boolean;
  since: string | null;
  /** Who switched it on. */
  by: string | null;
};
