// Builds an agent for ElevenLabs, and picks out the parts of one that this
// repository looks after, so that changes made in their dashboard are noticed.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

import type { AgentFlow, AgentToolName } from "../src/lib/agent";
import { transcriptCriteria } from "../src/lib/call-review";
import { hardRulesBlock } from "../src/lib/hard-rules";
import type { CallStage } from "../src/lib/june";
import { LLM, PLACEHOLDERS, SOUND, VOICE_AGENTS, VOICE_ID } from "./agents";
import { STAGE_VARIABLE } from "./tools";

const promptFile = (flow: AgentFlow) => new URL(`./prompts/${flow}.md`, import.meta.url);
const openingFile = (flow: AgentFlow) => new URL(`./prompts/${flow}.first.txt`, import.meta.url);
const clean = (text: string) => text.replace(/\r\n/g, "\n").trim();

/** Where June's prompt takes the rules both agents share (src/lib/hard-rules.ts). */
export const HARD_RULES_MARK = "<<HARD_RULES>>";
const withRules = (text: string) => text.replace(HARD_RULES_MARK, hardRulesBlock("client"));
/** Put back as the mark, so a pull does not copy the shared rules into the file. */
export const withoutRules = (text: string) => text.replace(hardRulesBlock("client"), HARD_RULES_MARK);

export const readPrompt = (flow: AgentFlow) => withRules(clean(readFileSync(promptFile(flow), "utf8")));
export const readOpening = (flow: AgentFlow) => clean(readFileSync(openingFile(flow), "utf8"));

export function writePrompts(flow: AgentFlow, prompt: string, opening: string) {
  writeFileSync(promptFile(flow), `${clean(prompt)}\n`);
  writeFileSync(openingFile(flow), `${clean(opening)}\n`);
}

/** How a June call is judged afterwards. Without these, "successful" says nothing. */
export const JUNE_CRITERIA = [
  {
    id: "one_topic_per_turn",
    name: "One topic at a time",
    goal: "June raised one topic per turn and never stacked several updates or questions in one turn.",
  },
  {
    id: "no_promises_or_prices",
    name: "No promises or prices",
    goal: "June never gave a price, a guarantee or a date the client had not been given before, never said a change they asked for will be made or when, and never said something is on its way. Saying their feedback or request is with a named person or the team to review is allowed.",
  },
  {
    id: "requests_passed_on",
    name: "Every request passed on",
    goal: "Every question, piece of feedback or email the client asked for was passed on with a tool before the call ended, and June told the client so.",
  },
  {
    id: "nothing_stale",
    name: "Nothing stale or self-answered",
    goal: "June did not raise anything that had already been settled, and never asked a question she then answered herself.",
  },
  {
    id: "clean_goodbye",
    name: "A clean goodbye",
    goal: "The call ended with June saying goodbye after the client had nothing more, without cutting the client off. A voicemail or a wrong person counts as met when June closed politely.",
  },
] as const;

/** What ElevenLabs writes down from each June call, for the team to look at. */
export const JUNE_DATA = {
  requests_made: { type: "string" as const, description: "Each thing the client asked for on the call, in a few words, separated by semicolons. Empty if none." },
  client_confused: { type: "boolean" as const, description: "Whether the client sounded confused or had to ask June to repeat or explain herself." },
};

/** What ElevenLabs judges from the transcript after a call. */
export const criteriaFor = (flow: AgentFlow) =>
  flow === "welcome_call"
    ? transcriptCriteria().map(({ id, name, goal }) => ({
        id,
        name,
        type: "prompt" as const,
        conversation_goal_prompt: goal,
      }))
    : flow === "all_in_one"
      ? JUNE_CRITERIA.map(({ id, name, goal }) => ({ id, name, type: "prompt" as const, conversation_goal_prompt: goal }))
      : [];

/**
 * June's call in stages, each a node of her workflow in ElevenLabs with its own short prompt
 * and its own tools on top of the few every stage has. The CRM keeps the same stages
 * (STAGE_TOOLS in src/lib/agent.ts), so a tool used in the wrong stage is refused anyway.
 */
export const JUNE_BASE_TOOLS: AgentToolName[] = [
  "schedule_callback",
  "transfer_to_human",
  "flag_do_not_call",
  "log_voicemail",
  "log_concern",
  "log_open_question",
];

export const JUNE_STAGES: Record<CallStage, { label: string; tools: AgentToolName[] }> = {
  opening: { label: "Opening", tools: ["confirm_identity"] },
  conversation: {
    label: "Conversation",
    tools: [
      "get_status",
      "get_next_topic",
      "get_history",
      "choose_book",
      "list_emails",
      "read_email",
      "list_files",
      "read_file",
      "compare_files",
      "check_forms",
      "read_form_answers",
      "look_up_listing",
      "check_job",
      "update_call_state",
      "get_missing_questions",
      "propose_answer",
      "propose_correction",
      "propose_client_update",
      "propose_checkpoint",
      "capture_revision_feedback",
      "log_discovery",
      "log_contact_window",
      "send_follow_up",
      "close_call",
    ],
  },
  // Anything more than an email goes back to the conversation first.
  escalation: { label: "Escalation", tools: ["get_status", "send_follow_up"] },
  closing: { label: "Closing", tools: ["close_call", "send_follow_up"] },
};

const stageFile = (stage: CallStage) => new URL(`./prompts/all_in_one.${stage}.md`, import.meta.url);
export const readStagePrompt = (stage: CallStage) => clean(readFileSync(stageFile(stage), "utf8"));

/** June's whole prompt in one, for when the workflow cannot be used. */
export const flatJunePrompt = () =>
  [readPrompt("all_in_one"), ...(["opening", "conversation", "escalation", "closing"] as const).map(readStagePrompt)].join("\n\n");

const isStage = (value: string) => ({
  type: "expression" as const,
  expression: {
    type: "eq_operator",
    left: { type: "dynamic_variable", name: STAGE_VARIABLE },
    right: { type: "string_literal", value },
  },
});
const asked = (condition: string) => ({ type: "llm" as const, condition });

type Knowledge = { type: "text"; name: string; id: string; usage_mode: "prompt" }[];

export const readFaq = () => clean(readFileSync(new URL("./prompts/welcome_call.faq.md", import.meta.url), "utf8"));

/** Approved entries June's prompt or the FAQ already covers, so nothing is said in two ways. */
const ALREADY_COVERED = ["who_is_june", "call_recording", "team_pm_am"];

/**
 * What June knows about how we work, as one document: the welcome call's FAQ, so both agents
 * answer alike, then the entries an admin approved that it does not cover.
 */
export function juneKnowledge(faq: string, entries: { topic: string; question: string; answer: string }[]) {
  const extra = entries.filter((e) => !ALREADY_COVERED.includes(e.topic));
  const section = (title: string, own: typeof extra) =>
    own.length === 0 ? [] : [`---\n\n## ${title}`, ...own.map((e) => `### ${e.question}\n\n**Answer:**\n${e.answer}`)];
  const isStage = (e: { topic: string }) => e.topic.startsWith("stage_");
  const isForm = (e: { topic: string }) => e.topic.startsWith("brief_");
  return [
    faq,
    ...section("8. The stages of a book", extra.filter(isStage)),
    ...section("9. The forms", extra.filter(isForm)),
    ...section("10. Files, listings and other questions", extra.filter((e) => !isStage(e) && !isForm(e))),
  ].join("\n\n");
}

/**
 * June's workflow. Moving from the opening to the conversation is decided by the CRM (the
 * stage her identity check returns), not by the model; the other moves are judged from the
 * conversation. `exact` false uses a judged condition there too, if an expression is refused.
 */
export function juneWorkflow(toolId: (tool: AgentToolName) => string, exact = true) {
  const node = (stage: CallStage, x: number, edges: string[]) => ({
    type: "override_agent" as const,
    label: JUNE_STAGES[stage].label,
    position: { x, y: 0 },
    edge_order: edges,
    additional_prompt: readStagePrompt(stage),
    additional_tool_ids: JUNE_STAGES[stage].tools.map(toolId),
    // Every stage has the agent's own knowledge document.
    additional_knowledge_base: [],
  });
  const confirmed = exact
    ? isStage("conversation")
    : asked("The person who answered has said they are the client, and mph_confirm_identity has answered.");
  return {
    prevent_subagent_loops: false,
    nodes: {
      start_node: { type: "start" as const, position: { x: 0, y: 0 }, edge_order: ["start_to_opening"] },
      opening: node("opening", 250, ["opening_to_conversation"]),
      // One edge per pair of stages: going back is its backward condition.
      conversation: node("conversation", 500, ["conversation_escalation", "conversation_closing"]),
      escalation: node("escalation", 750, ["conversation_escalation", "escalation_to_closing"]),
      closing: node("closing", 1000, ["conversation_closing"]),
    },
    edges: {
      start_to_opening: { source: "start_node", target: "opening", forward_condition: { type: "unconditional" as const } },
      opening_to_conversation: { source: "opening", target: "conversation", forward_condition: confirmed },
      conversation_escalation: {
        source: "conversation",
        target: "escalation",
        forward_condition: asked(
          "The client is upset or angry, raised a refund, cancellation, legal, copyright or money matter, said a promise was broken, or asked to speak to a person.",
        ),
        backward_condition: asked("A person has been arranged or the client is calm again, and the client wants to talk about something else."),
      },
      conversation_closing: {
        source: "conversation",
        target: "closing",
        forward_condition: asked("The client has said they have nothing more to talk about, or wants to end the call."),
        backward_condition: asked("The client raised a new question, request or piece of feedback instead of saying goodbye."),
      },
      escalation_to_closing: {
        source: "escalation",
        target: "closing",
        forward_condition: asked("A person has been arranged and the client has nothing more, or wants to end the call."),
      },
    },
  };
}

/** How June sounds and listens, set on every push. Her settings were never applied before. */
export function juneSettings(knowledge: Knowledge) {
  return {
    tts: { expressive_mode: true },
    turn: {
      // As on the welcome call: she waits for the client to finish.
      turn_eagerness: "patient",
      turn_timeout: 12,
      // No filler when a reply is slow: "Let me just check that." was heard with nothing after
      // it, and nudged her into calling tools again. Slow tools have their own line first.
      soft_timeout_config: { timeout_seconds: SOUND.fillerAfterSeconds },
    },
    agent: {
      disable_first_message_interruptions: true,
      prompt: {
        temperature: 0.5,
        max_tokens: 600,
        reasoning_effort: "low",
        // The whole document is in front of her, so nothing is searched for.
        rag: { enabled: false },
        knowledge_base: knowledge,
        built_in_tools: {
          end_call: {
            type: "system",
            name: "end_call",
            description: "Hang up, after goodbyes have been said (or after a voicemail or a wrong person).",
            params: { system_tool_type: "end_call" },
            interruption_mode: "disable_during_tool",
            disable_interruptions: true,
          },
          skip_turn: {
            type: "system",
            name: "skip_turn",
            description: "Stay quiet when the client asks for a moment, until they speak again.",
            params: { system_tool_type: "skip_turn" },
          },
          // No voicemail_detection: it would hang up without telling the CRM, which then could not
          // tell a voicemail from a dropped call. June leaves the message and calls mph_log_voicemail.
        },
      },
    },
  };
}

/**
 * Keeps these calls away from the workspace's own post-call webhook. An empty list
 * is not kept (ElevenLabs puts "transcript" back), so the one event left is one that
 * only Twilio calls with machine detection can raise, and these are neither.
 */
export const QUIET_WEBHOOKS = {
  events: ["answering_machine_detection"],
  exclude_transcript: true,
};

/** The parts of an agent this repository looks after. */
export type Managed = { prompt: string; firstMessage: string; toolIds: string[] };

export const localAgent = (flow: AgentFlow, toolIds: string[]): Managed => ({
  prompt: readPrompt(flow),
  firstMessage: readOpening(flow),
  toolIds: [...toolIds].sort(),
});

export function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

/** A new agent. Voice, model and privacy are set once and then left to ElevenLabs. */
export function agentConfig(flow: AgentFlow, managed: Managed) {
  const agent = VOICE_AGENTS[flow];
  return {
    name: agent.name,
    tags: ["mph-crm"],
    conversation_config: {
      tts: { voice_id: VOICE_ID },
      agent: {
        ...agentText(managed).agent,
        language: "en",
        dynamic_variables: { dynamic_variable_placeholders: PLACEHOLDERS },
        prompt: {
          ...agentText(managed).agent.prompt,
          llm: LLM,
          built_in_tools: {
            end_call: {
              type: "system",
              name: "end_call",
              description: "Hang up, after the call record has been closed and goodbyes said.",
              params: { system_tool_type: "end_call" },
            },
          },
        },
      },
      conversation: { max_duration_seconds: agent.maxMinutes * 60 },
    },
    platform_settings: {
      evaluation: { criteria: criteriaFor(flow) },
      // Only signed-in members of the workspace can open a conversation.
      auth: { enable_auth: true },
      privacy: {
        record_voice: false,
        retention_days: 30,
        delete_transcript_and_pii: true,
        delete_audio: true,
      },
      call_limits: { daily_limit: 50 },
      workspace_overrides: { webhooks: QUIET_WEBHOOKS },
    },
  };
}

/** The managed parts, shaped as ElevenLabs takes them in an update. */
export function agentText({ prompt, firstMessage, toolIds }: Managed) {
  return { agent: { first_message: firstMessage, prompt: { prompt, tool_ids: toolIds } } };
}

type RemoteAgent = {
  conversation_config: {
    agent?: { first_message?: string; prompt?: { prompt?: string; tool_ids?: string[] } };
  };
};

export function remoteAgent({ conversation_config }: RemoteAgent): Managed {
  const agent = conversation_config.agent;
  return {
    prompt: clean(agent?.prompt?.prompt ?? ""),
    firstMessage: clean(agent?.first_message ?? ""),
    toolIds: [...(agent?.prompt?.tool_ids ?? [])].sort(),
  };
}

type RemoteTool = {
  name?: string;
  description?: string;
  api_schema?: { request_body_schema?: unknown };
  execution_mode?: string;
  pre_tool_speech?: string;
  tool_call_sound?: string | null;
  interruption_mode?: string;
  assignments?: { dynamic_variable?: string; value_path?: string }[];
};

/** The parts of a tool this repository looks after. Its address changes with every tunnel. */
export const remoteTool = ({ name, description, api_schema, ...settings }: RemoteTool) => ({
  name,
  description,
  body: api_schema?.request_body_schema ?? null,
  // How it runs: in the background, with a sound, or setting the call's stage.
  execution: settings.execution_mode ?? "immediate",
  speech: settings.pre_tool_speech ?? "auto",
  sound: settings.tool_call_sound ?? null,
  interruption: settings.interruption_mode ?? "allow",
  assignments: (settings.assignments ?? []).map((a) => `${a.dynamic_variable}=${a.value_path}`).join(","),
});
