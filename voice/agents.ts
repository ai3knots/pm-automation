// The three voice agents, as ElevenLabs is to be told about them. Prompts and
// opening lines are in prompts/. Nothing here is secret.
import type { AgentFlow, AgentToolName } from "../src/lib/agent";

export const COMPANY = "Marketing & Publishing House LLC";

/** June's voice. Set when an agent is made, then left to ElevenLabs. */
export const VOICE_ID = "eXpIbVcVbLo8ZJQDlDnl";

/** Starting choice. Change it in ElevenLabs if replies feel slow; it is never overwritten. */
export const LLM = "claude-sonnet-5-5";

/** Filled in for each test call. The token's name keeps it out of the model's sight. */
export const TOKEN_VARIABLE = "secret__session_token";
export const PLACEHOLDERS: Record<string, string> = {
  client_name: "the author",
  book_title: "your book",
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
    tools: [...EVERY_AGENT, "propose_client_update"],
    maxMinutes: 10,
  },
  brief_gathering: {
    name: "MPH CRM - Brief Gathering",
    tools: [...EVERY_AGENT, "get_missing_questions", "propose_answer"],
    maxMinutes: 20,
  },
  welcome_call: {
    name: "MPH CRM - Welcome Call",
    tools: [...EVERY_AGENT, "propose_correction", "propose_checkpoint"],
    maxMinutes: 20,
  },
};
