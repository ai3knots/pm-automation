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
  /** What June knows about how we work: one text document that is always in her prompt. */
  juneKnowledge?: { id: string; hash: string };
  /** What came before it: one searched document per entry. Removed by the next push. */
  knowledge?: Record<string, { id: string; hash: string }>;
  /** The welcome call's FAQ: one text document that is always in the prompt. */
  welcomeFaq?: { id: string; hash: string };
  /** Our own post-call webhook in the workspace, for June's calls. */
  webhookId?: string;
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

type Conversation = {
  status: string;
  metadata?: { call_duration_secs?: number } | null;
  transcript?: { role: string; message: string | null }[];
  analysis?: {
    evaluation_criteria_results?: Record<
      string,
      { criteria_id: string; result: "success" | "failure" | "unknown"; rationale: string }
    >;
  } | null;
};

/** The transcript and judgements of a finished conversation. Null: not ready yet. */
export async function readAnalysis(conversationId: string) {
  const found = await eleven<Conversation>("GET", `/v1/convai/conversations/${conversationId}`);
  if (found.status !== "done" || !found.analysis) return null;
  return {
    // How long the line was open: a call that drops as it connects lasts a second or two.
    durationSecs: found.metadata?.call_duration_secs,
    transcript: (found.transcript ?? []).flatMap((turn) =>
      turn.message
        ? [{ speaker: turn.role === "agent" ? ("agent" as const) : ("caller" as const), text: turn.message }]
        : [],
    ),
    judgements: Object.values(found.analysis.evaluation_criteria_results ?? {}).map((r) => ({
      id: r.criteria_id,
      result: r.result,
      rationale: r.rationale,
    })),
  };
}

/**
 * Rings a number over the SIP trunk. Answers at once with the conversation's ID, so the
 * call is tied to its session even if it drops as it connects.
 */
export const dialSip = (call: {
  agentId: string;
  phoneNumberId: string;
  to: string;
  variables: Record<string, string>;
}) =>
  eleven<{ success: boolean; message: string; conversation_id: string | null }>(
    "POST",
    "/v1/convai/sip-trunk/outbound-call",
    {
      agent_id: call.agentId,
      agent_phone_number_id: call.phoneNumberId,
      to_number: call.to,
      async: true,
      conversation_initiation_client_data: { dynamic_variables: call.variables },
      telephony_call_config: { ringing_timeout_secs: 45 },
    },
  );

/** Whether the talking is over, however it ended. */
export async function hasHungUp(conversationId: string) {
  const { status } = await eleven<Conversation>("GET", `/v1/convai/conversations/${conversationId}`);
  return status === "processing" || status === "done" || status === "failed";
}

/** What the next test call from the dashboard is given. */
export const setVariables = (agentId: string, values: Record<string, string>) =>
  eleven("PATCH", `/v1/convai/agents/${agentId}`, {
    conversation_config: { agent: { dynamic_variables: { dynamic_variable_placeholders: values } } },
  });

export type SimulatedTurn = {
  role: string;
  message: string | null;
  tool_calls?: { tool_name: string; params_as_json: string }[];
  tool_results?: { tool_name: string; result_value: string; is_error: boolean; tool_latency_secs?: number }[];
};
type TestRun = {
  status: "pending" | "passed" | "failed" | "cancelled";
  agent_responses?: SimulatedTurn[] | SimulatedTurn | null;
  condition_result?: { result: string; rationale?: { summary?: string; messages?: string[] } } | null;
};

/**
 * One conversation between an agent and a simulated caller, with the agent's real tools
 * (nothing mocked). ElevenLabs runs it as a saved test, which is deleted afterwards. The
 * variables, including the session token, are kept by ElevenLabs only while it runs.
 */
export async function simulate(
  agentId: string,
  spec: {
    name: string;
    variables: Record<string, string>;
    scenario: string;
    successConditions: string[];
    maxTurns: number;
  },
) {
  const { id: testId } = await eleven<{ id: string }>("POST", "/v1/convai/agent-testing/create", {
    type: "simulation",
    name: spec.name,
    dynamic_variables: spec.variables,
    simulation_scenario: spec.scenario,
    simulation_max_turns: spec.maxTurns,
    success_conditions: spec.successConditions,
    tool_mock_config: { mocking_strategy: "none" },
  });
  try {
    const { id: invocationId } = await eleven<{ id: string }>("POST", `/v1/convai/agents/${agentId}/run-tests`, {
      name: spec.name,
      tests: [{ test_id: testId }],
    });
    let run: TestRun | undefined;
    // A long call can take several minutes.
    for (let i = 0; i < 180 && (!run || run.status === "pending"); i++) {
      await new Promise((done) => setTimeout(done, 5000));
      run = (await eleven<{ test_runs: TestRun[] }>("GET", `/v1/convai/test-invocations/${invocationId}`)).test_runs[0];
    }
    return {
      status: run?.status ?? "pending",
      turns: ([] as SimulatedTurn[]).concat(run?.agent_responses ?? []),
      judged: run?.condition_result ?? null,
    };
  } finally {
    await eleven("DELETE", `/v1/convai/agent-testing/${testId}`).catch(() => {});
  }
}
