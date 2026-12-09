// Each CRM tool as an ElevenLabs webhook tool. What the CRM accepts is decided in
// src/server/agent/tools.ts; tests/voice.test.ts keeps the two in step.
import {
  type AgentToolName,
  CALL_VERSIONS,
  CLIENT_FIELDS,
  CONTACTS,
  DISCOVERY_KINDS,
  DISCOVERY_TOPICS,
  HANDOVER_REASONS,
  PROJECT_FIELDS,
} from "../src/lib/agent";
import { CONCERN_SEVERITIES, HEALTH_RATINGS } from "../src/lib/health";
import { BRIEF_TYPES } from "../src/lib/intake";
import { TOKEN_VARIABLE } from "./agents";

type Param = {
  type: "string";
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

const forWhom = choice(
  "Who it is for: project_manager for the work, files and dates; account_manager for goals, services, money and the relationship.",
  CONTACTS,
);
const optionalFor = { ...forWhom, optional: true };

export const VOICE_TOOLS: Record<AgentToolName, VoiceTool> = {
  get_status: {
    name: "mph_get_status",
    description:
      "Get what may be told to the client about their project: team, book, plans, dates, work in progress, what is waiting on them, what they have already told us, and times to offer for a callback. Call once the caller has confirmed who they are. If rules.needsPerson is true, do not discuss the project: offer a call from the team.",
    params: {},
  },
  log_concern: {
    name: "mph_log_concern",
    description:
      "Record a worry or complaint for the team. If the result says needsPerson, pause the call's agenda and offer a callback.",
    params: {
      summary: text("The concern in one or two sentences, in the caller's meaning. At most 500 characters."),
      severity: choice(
        "major when they are upset or disputing something, or mention a refund, cancellation, legal or copyright matter, or leaving. minor for a worry, or a promise mentioned calmly.",
        CONCERN_SEVERITIES,
      ),
    },
  },
  log_open_question: {
    name: "mph_log_open_question",
    description: "Pass a question the caller asked, that you cannot answer, to their team.",
    params: {
      question: text("The question in one sentence, for the team. At most 150 characters."),
      forClient: text(
        "What is being checked, as it will read in a message to the client: say 'your', and start with Whether, How, When, What or Which. For example: Whether your pencil sketches will print clearly. It is what the team will check or sort out for them, never a question about their own plans. At most 150 characters.",
      ),
      for: optionalFor,
    },
  },
  schedule_callback: {
    name: "mph_schedule_callback",
    description: "Ask a person to call the client back.",
    params: {
      about: text("What the call back is about. At most 120 characters."),
      preferredTime: text("When they would like it, in their words. At most 50 characters.", {
        optional: true,
      }),
      for: optionalFor,
    },
  },
  transfer_to_human: {
    name: "mph_transfer_to_human",
    description:
      "Only after the client chooses a person: asks them to call and closes the call record. Nothing can be recorded afterwards, so log concerns and the call note first.",
    params: {
      reason: choice(
        "Why a person is needed. no_ai: they would rather talk to a person than an AI.",
        HANDOVER_REASONS,
      ),
      for: optionalFor,
      preferredTime: text("When they would like the call, in their words. At most 50 characters.", {
        optional: true,
      }),
    },
  },
  log_call_note: {
    name: "mph_log_call_note",
    description: "Write a short internal note of the call, near the end. No sensitive personal details.",
    params: {
      summary: text("What was discussed and agreed. At most 1000 characters."),
      version: {
        ...choice("short only if you did the five-minute version of a welcome call.", CALL_VERSIONS),
        optional: true,
      },
    },
  },
  end_call: {
    name: "mph_close_record",
    description:
      "Close the call record. Call last and on its own, after everything else has been saved, then say goodbye and use end_call to hang up.",
    params: {},
  },
  get_missing_questions: {
    name: "mph_get_missing_questions",
    description:
      "Get the book brief questions not yet answered. Each has a briefType and field to send back with the answer, and sometimes an explanation of what it means that you may say.",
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
      "Suggest a correction or addition: the client's contact details or preferred channel, the book's title or genre, or the date they hope to have it by. A person checks it first.",
    params: {
      target: choice("client for contact details, project for the book.", ["client", "project"]),
      field: choice(
        `For client: ${CLIENT_FIELDS.join(", ")}. For project: ${PROJECT_FIELDS.join(", ")}.`,
        [...CLIENT_FIELDS, ...PROJECT_FIELDS],
      ),
      value: text("The corrected value. For clientTargetDate use YYYY-MM-DD, and only for a definite date."),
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
  capture_revision_feedback: {
    name: "mph_capture_revision_feedback",
    description:
      "Send the client's feedback on a piece of work, in full, after reading it back. The Project Manager reviews it. It does not approve anything or start a revision round.",
    params: {
      work: text("The title of the work, exactly as the project status gives it."),
      feedback: text("Everything they want changed or said about it, in their meaning. At most 2000 characters."),
    },
  },
  log_discovery: {
    name: "mph_log_discovery",
    description:
      "Note what you learn about the author's goals. Listening only: never suggest or price anything.",
    params: {
      kind: choice(
        "answer: something they told you about their goals. interest: they showed interest in a service, for the Account Manager.",
        DISCOVERY_KINDS,
      ),
      topic: choice("What it is about.", DISCOVERY_TOPICS),
      text: text("In their meaning, one or two sentences. At most 500 characters."),
    },
  },
  flag_do_not_call: {
    name: "mph_flag_do_not_call",
    description:
      "Only when the client asks you to stop calling them, and has said yes after you read that back. Switches on Do not call. Only staff can switch it off.",
    params: {},
  },
  log_voicemail: {
    name: "mph_log_voicemail",
    description:
      "After leaving a voicemail. Books the retry or asks a person to call, and closes the call record.",
    params: {},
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
