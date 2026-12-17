// Pure shared DTOs and display labels for the AI harness trace viewer and autonomy readiness UI.
import type { AutopilotKind, AutopilotMode } from "./ai-autopilot";

export type HarnessRunStatus =
  | "running"
  | "completed"
  | "stopped_max_steps"
  | "stopped_budget"
  | "stopped_loop"
  | "failed";

export const HARNESS_STATUS_LABELS: Record<HarnessRunStatus, string> = {
  running: "Running",
  completed: "Completed",
  stopped_max_steps: "Max steps",
  stopped_budget: "Budget limit",
  stopped_loop: "Loop stopped",
  failed: "Failed",
};

export type HarnessRunDto = {
  id: string;
  agent: string;
  projectId: string | null;
  bookTitle: string | null;
  clientId: string | null;
  clientName: string | null;
  actorStaffId: string | null;
  actorStaffName: string | null;
  trigger: string;
  model: string;
  promptVersion: string;
  status: HarnessRunStatus;
  stepsUsed: number;
  maxSteps: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  cacheHitPct: number;
  toolCallCount: number;
  blockedCount: number;
  durationMs: number | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
};

export type HarnessStepDto = {
  id: string;
  stepIndex: number;
  kind: "user" | "model" | "tool_call" | "tool_result" | "hook_blocked" | "error";
  toolName: string | null;
  callId: string | null;
  verdict: string | null;
  latencyMs: number | null;
  payload: Record<string, unknown> | null;
  createdAt: string;
};

export type HarnessRunDetailDto = {
  run: HarnessRunDto & { finalOutput: Record<string, unknown> | null };
  steps: HarnessStepDto[];
};

export type ReadinessStatus = "automatic" | "ready" | "observe" | "off";

export type AutonomyReadinessRow = {
  kind: AutopilotKind;
  label: string;
  mode: AutopilotMode;
  executed7d: number;
  queued7d: number;
  dropped7d: number;
  failed7d: number;
  readiness: ReadinessStatus;
  note: string;
};

export type AutonomyReadinessDto = {
  windowDays: number;
  harnessRuns7d: number;
  interactiveAuditRuns7d: number;
  completedPct: number;
  totalInputTokens7d: number;
  totalCachedTokens7d: number;
  cacheHitPct7d: number;
  kinds: AutonomyReadinessRow[];
};
