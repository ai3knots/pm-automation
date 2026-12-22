// The three voice agents, as ElevenLabs is to be told about them. Prompts and
// opening lines are in prompts/. Nothing here is secret.
import { type AgentFlow, type AgentToolName, VOICEMAIL_RETRY } from "../src/lib/agent";
import { SESSION_TOKEN_VARIABLE } from "../src/lib/june";

export const COMPANY = "Marketing & Publishing House LLC";

/** June's voice. Set when an agent is made, then left to ElevenLabs. */
export const VOICE_ID = "eXpIbVcVbLo8ZJQDlDnl";

/** Starting choice. Change it in ElevenLabs if replies feel slow; it is never overwritten. */
export const LLM = "claude-sonnet-5-5";

/** Filled in for each test call. The token's name keeps it out of the model's sight. */
export const TOKEN_VARIABLE = SESSION_TOKEN_VARIABLE;
export const PLACEHOLDERS: Record<string, string> = {
  client_first_name: "the author",
  book_title: "your book",
  // Needed before the status is read, for a voicemail.
  pm_name: "your Project Manager",
  am_name: "your Account Manager",
  // How the client likes to be reached, for the welcome call.
  preferred_channel: "the way you prefer",
  retry_window: VOICEMAIL_RETRY,
  // An outbound call rings the number on record; only an inbound call can be a stranger.
  caller_known: "yes",
  // Where June's workflow starts. Her tools move it on.
  call_stage: "opening",
  [TOKEN_VARIABLE]: "not-set",
};

const EVERY_AGENT: AgentToolName[] = [
  "get_status",
  "log_concern",
  "log_open_question",
  "schedule_callback",
  "transfer_to_human",
  "log_call_note",
  "end_call",
  "flag_do_not_call",
  "log_voicemail",
];

export type VoiceAgent = {
  name: string;
  /** Each must also be allowed for this kind of call in FLOW_TOOLS. */
  tools: AgentToolName[];
  maxMinutes: number;
};

export const VOICE_AGENTS: Record<AgentFlow, VoiceAgent> = {
  status_update: {
    name: "MPH CRM - Status Update",
    tools: [
      ...EVERY_AGENT,
      "propose_client_update",
      "propose_correction",
      "capture_revision_feedback",
      "log_discovery",
    ],
    maxMinutes: 10,
  },
  brief_gathering: {
    name: "MPH CRM - Brief Gathering",
    tools: [
      ...EVERY_AGENT,
      "get_missing_questions",
      "propose_answer",
      "propose_client_update",
      "capture_revision_feedback",
      "log_discovery",
    ],
    maxMinutes: 20,
  },
  welcome_call: {
    name: "MPH CRM - Welcome Call",
    tools: [
      ...EVERY_AGENT,
      "propose_correction",
      "propose_checkpoint",
      "log_discovery",
      "propose_client_update",
      "send_email",
      "send_form_links",
      "log_contact_window",
      "get_missing_questions",
      "propose_answer",
    ],
    maxMinutes: 20,
  },
  all_in_one: {
    name: "MPH CRM - June",
    // The note and the close are one tool on this call: close_call.
    tools: [
      ...EVERY_AGENT.filter((t) => t !== "log_call_note" && t !== "end_call"),
      "confirm_identity",
      "get_next_topic",
      "get_history",
      "close_call",
      "get_missing_questions",
      "propose_answer",
      "propose_correction",
      "propose_checkpoint",
      "propose_client_update",
      "capture_revision_feedback",
      "log_discovery",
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
    maxMinutes: 40,
  },
};

/**
 * How the agents sound. Applied only by `npm run voice -- tune`, so that later
 * changes made by ear in ElevenLabs are not overwritten by a push. June's push
 * keeps the filler off too.
 */
export const SOUND = {
  temperature: 0.5,
  expressive: true,
  /** No "one second" filler: on a real call it was heard after most saves. -1 is off. */
  fillerAfterSeconds: -1,
  /** Waits longer before replying. Brief gathering was set to patient by ear, so it stays so. */
  patient: ["welcome_call", "brief_gathering"] as AgentFlow[],
  /** No "let me pull that up": the prompt has her answer first, then look. */
  quietWhileLooking: ["get_status"] as AgentToolName[],
  /** Speaking over the goodbye made it start again. */
  hangUpInterruption: "disable_during_tool",
};
