// Builds an agent for ElevenLabs, and picks out the parts of one that this
// repository looks after, so that changes made in their dashboard are noticed.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

import type { AgentFlow } from "../src/lib/agent";
import { LLM, PLACEHOLDERS, VOICE_AGENTS } from "./agents";

const promptFile = (flow: AgentFlow) => new URL(`./prompts/${flow}.md`, import.meta.url);
const openingFile = (flow: AgentFlow) => new URL(`./prompts/${flow}.first.txt`, import.meta.url);
const clean = (text: string) => text.replace(/\r\n/g, "\n").trim();

export const readPrompt = (flow: AgentFlow) => clean(readFileSync(promptFile(flow), "utf8"));
export const readOpening = (flow: AgentFlow) => clean(readFileSync(openingFile(flow), "utf8"));

export function writePrompts(flow: AgentFlow, prompt: string, opening: string) {
  writeFileSync(promptFile(flow), `${clean(prompt)}\n`);
  writeFileSync(openingFile(flow), `${clean(opening)}\n`);
}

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
      agent: {
        ...agentText(managed).agent,
        language: "en",
        // The consent question has to be heard in full.
        disable_first_message_interruptions: true,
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
      // Only signed-in members of the workspace can open a conversation.
      auth: { enable_auth: true },
      privacy: {
        record_voice: false,
        retention_days: 30,
        delete_transcript_and_pii: true,
        delete_audio: true,
      },
      call_limits: { daily_limit: 50 },
      // Keeps these calls away from the workspace's own post-call webhook: the one
      // event left only happens when dialling out fails, and these agents never dial.
      // An empty list is not kept; ElevenLabs puts "transcript" back.
      workspace_overrides: {
        webhooks: { events: ["call_initiation_failure"], exclude_transcript: true },
      },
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
};

/** The parts of a tool this repository looks after. Its address changes with every tunnel. */
export const remoteTool = ({ name, description, api_schema }: RemoteTool) => ({
  name,
  description,
  body: api_schema?.request_body_schema ?? null,
});
