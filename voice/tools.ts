// Each CRM tool as an ElevenLabs webhook tool. What the CRM accepts is decided in
// src/server/agent/tools.ts; tests/voice.test.ts keeps the two in step.
import {
  type AgentToolName,
  CLIENT_FIELDS,
  HANDOVER_REASONS,
  PROJECT_FIELDS,
} from "../src/lib/agent";
import { CONCERN_SEVERITIES, HEALTH_RATINGS } from "../src/lib/health";
import { BRIEF_TYPES } from "../src/lib/intake";
import { TOKEN_VARIABLE } from "./agents";

type Param = {
  type: "string" | "boolean";
  description: string;
  enum?: string[];
  optional?: boolean;
};

export type VoiceTool = {
  /** The name the agent sees. The prefix keeps these apart from others in the workspace. */
  name: string;
  description: string;
  params: Record<string, Param>;
};

const text = (description: string, extra: Partial<Param> = {}): Param => ({
  type: "string",
  description,
  ...extra,
});
const choice = (description: string, values: readonly string[]) =>
  text(description, { enum: [...values] });
const yesNo = (description: string): Param => ({ type: "boolean", description });

export const VOICE_TOOLS: Record<AgentToolName, VoiceTool> = {
  record_consent: {
    name: "mph_record_consent",
    description:
      "Call immediately after the caller answers the opening question, before anything else. If the result says continue is false, say goodbye and hang up.",
    params: {
      aiAccepted: yesNo("True only if they clearly agreed to talk with an AI."),
      recordingAccepted: yesNo("True only if they clearly agreed to be recorded and written down."),
    },
  },
  get_status: {
    name: "mph_get_status",
    description:
      "Get what may be told to the client about their project: book, team names, stage, work in progress, dates, next steps. Call after consent. If rules.handOverToHuman is true, hand over.",
    params: {},
  },
  log_concern: {
    name: "mph_log_concern",
    description:
      "Record a worry or complaint for the team. If the result says handOverToHuman, hand over.",
    params: {
      summary: text("The concern in one or two sentences, in the caller's meaning. At most 500 characters."),
      severity: choice(
        "major for a complaint, dispute, refund, broken promise or threat to leave; otherwise minor.",
        CONCERN_SEVERITIES,
      ),
    },
  },
  log_open_question: {
    name: "mph_log_open_question",
    description: "Pass a question the caller asked, that you cannot answer, to their team.",
    params: { question: text("The question in one sentence. At most 150 characters.") },
  },
  schedule_callback: {
    name: "mph_schedule_callback",
    description: "Ask a person to call the client back.",
    params: {
      about: text("What the call back is about. At most 120 characters."),
      preferredTime: text("When they would like it, in their words. At most 50 characters.", {
        optional: true,
      }),
    },
  },
  transfer_to_human: {
    name: "mph_transfer_to_human",
    description:
      "Hand the matter to a person and close the call record. Nothing else can be recorded afterwards, so log concerns first.",
    params: { reason: choice("Why a person is needed.", HANDOVER_REASONS) },
  },
  log_call_note: {
    name: "mph_log_call_note",
    description: "Write a short internal note of the call, near the end. No sensitive personal details.",
    params: { summary: text("What was discussed and agreed. At most 1000 characters.") },
  },
  end_call: {
    name: "mph_close_record",
    description: "Close the call record. Call last, then say goodbye and use end_call to hang up.",
    params: {},
  },
  get_missing_questions: {
    name: "mph_get_missing_questions",
    description:
      "Get the book brief questions not yet answered. Each has a briefType and field to send back with the answer.",
    params: {},
  },
  propose_answer: {
    name: "mph_propose_answer",
    description:
      "Send one answer, after reading it back and hearing yes. A person checks it before it is saved.",
    params: {
      briefType: choice("The briefType of the question.", BRIEF_TYPES),
      field: text("The field of the question, exactly as given."),
      value: text(
        "The answer. For options, the option text. Separate several options or list items with semicolons. Digits only for numbers.",
      ),
    },
  },
  propose_correction: {
    name: "mph_propose_correction",
    description:
      "Suggest a correction to the client's contact details or the book's title or genre. A person checks it first.",
    params: {
      target: choice("client for contact details, project for the book.", ["client", "project"]),
      field: choice(
        `For client: ${CLIENT_FIELDS.join(", ")}. For project: ${PROJECT_FIELDS.join(", ")}.`,
        [...CLIENT_FIELDS, ...PROJECT_FIELDS],
      ),
      value: text("The corrected value."),
    },
  },
  propose_checkpoint: {
    name: "mph_propose_checkpoint",
    description:
      "At the end of a welcome call, suggest how the client feels. A person decides. Never say the rating aloud.",
    params: {
      rating: choice("green: satisfied. yellow: hesitant or worried. red: unhappy.", HEALTH_RATINGS),
      reason: text("What this is based on. At most 500 characters."),
    },
  },
  propose_client_update: {
    name: "mph_propose_client_update",
    description:
      "Suggest a short factual update that would be safe to repeat to the client later. A person decides.",
    params: { summary: text("The update. No claims, prices or internal matters.") },
  },
};

export type Wiring = {
  /** Where ElevenLabs can reach the CRM. */
  baseUrl: string;
  /** The ElevenLabs workspace secret holding AGENT_PLATFORM_SECRET. */
  secretId: string;
};

export const toolUrl = (baseUrl: string, tool: AgentToolName) =>
  `${baseUrl.replace(/\/+$/, "")}/api/agent/tools/${tool}`;

/** The tool_config ElevenLabs is given. */
export function toolConfig(tool: AgentToolName, { baseUrl, secretId }: Wiring) {
  const { name, description, params } = VOICE_TOOLS[tool];
  const entries = Object.entries(params);
  return {
    type: "webhook" as const,
    name,
    description,
    response_timeout_secs: 20,
    // The CRM's refusals are fixed, safe sentences, so the agent may read them.
    tool_error_handling_mode: "passthrough" as const,
    api_schema: {
      url: toolUrl(baseUrl, tool),
      method: "POST" as const,
      request_headers: {
        "x-agent-secret": { secret_id: secretId },
        "x-agent-session": { variable_name: TOKEN_VARIABLE },
        "x-agent-conversation": { variable_name: "system__conversation_id" },
      },
      // ElevenLabs wants a body on every POST, so a tool with nothing to say sends {}.
      request_body_schema: {
        type: "object" as const,
        required: entries.filter(([, p]) => !p.optional).map(([key]) => key),
        properties: Object.fromEntries(
          entries.map(([key, p]) => [
            key,
            { type: p.type, description: p.description, ...(p.enum ? { enum: p.enum } : {}) },
          ]),
        ),
      },
    },
  };
}
