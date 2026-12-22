// Core types for the custom CRM AI harness: typed tools, ADK-style hooks, and bounded run options.
import type { z } from "zod";

import type { Db } from "../../../db/client";
import type { AiHarnessStatus } from "../../../db/schema";
import type { AutopilotKind } from "../../../lib/ai-autopilot";
import type { AiTurnMessage, AiTurnResponse } from "../provider";

export type HarnessEnv = Record<string, string | undefined>;

export const HARNESS_AGENTS = [
  "inbound_coordinator",
  "progress_coordinator",
  "project_coordinator",
  "client_agent",
  "client_comms",
  "client_audit",
] as const;

export type HarnessAgent = (typeof HARNESS_AGENTS)[number];

export type HarnessToolContext = {
  db: Db;
  runId: string;
  agent: string;
  projectId: string | null;
  clientId?: string | null;
  actorStaffId?: string | null;
  stepIndex: number;
  now: Date;
  env: HarnessEnv;
};

export type ToolExecutionResult = {
  ok: boolean;
  verdict?: string;
  output?: Record<string, unknown>;
  error?: string;
};

export type HarnessTool<S extends z.ZodType = z.ZodType> = {
  name: string;
  description: string;
  /** "read" tools fetch scoped context; "write" tools pass through policy hooks before mutating state. */
  access: "read" | "write";
  /** Optional AutopilotKind checked automatically by policyHooks() on write tools. */
  autopilotKind?: AutopilotKind;
  schema: S;
  execute: (ctx: HarnessToolContext, args: z.infer<S>) => Promise<ToolExecutionResult>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyHarnessTool = HarnessTool<z.ZodType<any>>;

/** Helper that preserves parameter inference when defining a harness tool. */
export function defineTool<S extends z.ZodType>(spec: HarnessTool<S>): HarnessTool<S> {
  return spec;
}

export type BeforeModelDecision = {
  abort: true;
  status?: Exclude<AiHarnessStatus, "running" | "completed">;
  reason: string;
};

export type HarnessHooks = {
  beforeModel?: (ctx: {
    db: Db;
    runId: string;
    agent: string;
    projectId: string | null;
    clientId?: string | null;
    actorStaffId?: string | null;
    stepIndex: number;
    now: Date;
    env: HarnessEnv;
  }) => Promise<BeforeModelDecision | void>;
  afterModel?: (
    ctx: {
      db: Db;
      runId: string;
      agent: string;
      projectId: string | null;
      clientId?: string | null;
      actorStaffId?: string | null;
      stepIndex: number;
      now: Date;
      env: HarnessEnv;
    },
    response: AiTurnResponse,
  ) => Promise<void>;
  beforeTool?: (
    ctx: HarnessToolContext,
    tool: AnyHarnessTool,
    args: Record<string, unknown>,
  ) => Promise<ToolExecutionResult | void>;
  afterTool?: (
    ctx: HarnessToolContext,
    tool: AnyHarnessTool,
    args: Record<string, unknown>,
    result: ToolExecutionResult,
  ) => Promise<void>;
};

export type HarnessEvent =
  | { type: "tool_start"; tool: string; callId: string; label?: string; detail?: string }
  | { type: "tool_end"; tool: string; callId: string; ok: boolean; label?: string; detail?: string }
  | { type: "text_delta"; delta: string }
  | { type: "citations"; citations: unknown[] }
  | { type: "done"; runId: string | null; status: HarnessStatus; text: string }
  | { type: "error"; error: string };

export type HarnessOptions = {
  agent: string;
  projectId?: string | null;
  clientId?: string | null;
  actorStaffId?: string | null;
  trigger: string;
  triggerKey?: string | null;
  model: string;
  promptVersion: string;
  system: string;
  initialMessages?: AiTurnMessage[];
  initialUserMessage: string;
  onEvent?: (event: HarnessEvent) => void | Promise<void>;
  tools: readonly AnyHarnessTool[];
  hooks?: HarnessHooks;
  maxSteps?: number;
  maxTotalTokens?: number;
  maxDurationMs?: number;
  maxRepeatToolCalls?: number;
  temperature?: number;
  now?: Date;
  env?: HarnessEnv;
  persist?: boolean;
};

export type HarnessStatus = Exclude<AiHarnessStatus, "running">;

export type HarnessResult = {
  runId: string | null;
  status: HarnessStatus;
  text: string;
  stepsUsed: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reason?: string;
  error?: string;
};
