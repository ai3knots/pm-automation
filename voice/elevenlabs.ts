// The few ElevenLabs requests needed, and the note of what was made there.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import type { AgentFlow, AgentToolName } from "../src/lib/agent";
import { toolUrl } from "./tools";

const API = "https://api.elevenlabs.io";

export async function eleven<T>(method: string, path: string, body?: unknown): Promise<T> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error("ELEVENLABS_API_KEY is not set in .env.local");
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { "xi-api-key": key, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`ElevenLabs ${method} ${path}: ${response.status} ${text.slice(0, 800)}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/** Only things listed here are ever changed. The workspace holds other work. */
export type Made = {
  secretId?: string;
  tools: Partial<Record<AgentToolName, { id: string; local: string; remote: string }>>;
  agents: Partial<Record<AgentFlow, { id: string; local: string; remote: string }>>;
};

const file = new URL("./elevenlabs.json", import.meta.url);

export const readMade = (): Made =>
  existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { tools: {}, agents: {} };

export const saveMade = (made: Made) => writeFileSync(file, `${JSON.stringify(made, null, 2)}\n`);

export const agentPage = (id: string) => `https://elevenlabs.io/app/agents/agents/${id}`;

/** Where the tools point between test calls: nowhere. */
export const NOT_CONNECTED = "https://crm-not-connected.invalid";

export async function pointTools(made: Made, baseUrl: string) {
  for (const [tool, entry] of Object.entries(made.tools)) {
    const path = `/v1/convai/tools/${entry.id}`;
    const { tool_config } = await eleven<{ tool_config: { api_schema: object } }>("GET", path);
    // Everything else is sent back as it is, so edits made in ElevenLabs stay.
    await eleven("PATCH", path, {
      tool_config: {
        ...tool_config,
        api_schema: { ...tool_config.api_schema, url: toolUrl(baseUrl, tool as AgentToolName) },
      },
    });
  }
}

/** What the next test call from the dashboard is given. */
export const setVariables = (agentId: string, values: Record<string, string>) =>
  eleven("PATCH", `/v1/convai/agents/${agentId}`, {
    conversation_config: { agent: { dynamic_variables: { dynamic_variable_placeholders: values } } },
  });
