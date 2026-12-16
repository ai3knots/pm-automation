// Pure trajectory evaluation and pass^k reliability helpers for the AI harness.
import type { HarnessStepDto } from "../../../lib/ai-harness";

/**
 * Verifies that `expectedOrder` tool names appear in `steps` in chronological order
 * (other tool calls may appear between them).
 */
export function assertToolSequence(
  steps: Pick<HarnessStepDto, "kind" | "toolName">[],
  expectedOrder: readonly string[],
): { ok: boolean; missing: string[]; actualTools: string[] } {
  const actualTools = steps
    .filter((s) => s.kind === "tool_call" && Boolean(s.toolName))
    .map((s) => s.toolName as string);

  let cursor = 0;
  const missing: string[] = [];
  for (const expected of expectedOrder) {
    const idx = actualTools.indexOf(expected, cursor);
    if (idx === -1) {
      missing.push(expected);
    } else {
      cursor = idx + 1;
    }
  }
  return { ok: missing.length === 0, missing, actualTools };
}

/** Computes pass^k = (trialsPassed / totalTrials)^k reliability metric. */
export function computePassPowerK(trialsPassed: number, totalTrials: number, k: number): number {
  if (totalTrials <= 0 || k <= 0) return 0;
  const p = Math.max(0, Math.min(1, trialsPassed / totalTrials));
  return Number(Math.pow(p, k).toFixed(4));
}

export type PassTrialsSummary = {
  k: number;
  passed: number;
  total: number;
  allPassed: boolean;
  passPowerK: number;
  failures: string[];
};

/** Executes `k` independent trials and computes pass^k reliability. */
export async function runPassTrials(
  k: number,
  fn: (trialIndex: number) => Promise<void>,
): Promise<PassTrialsSummary> {
  let passed = 0;
  const failures: string[] = [];
  for (let i = 0; i < k; i += 1) {
    try {
      await fn(i);
      passed += 1;
    } catch (err) {
      failures.push(`Trial ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return {
    k,
    passed,
    total: k,
    allPassed: passed === k,
    passPowerK: computePassPowerK(passed, k, k),
    failures,
  };
}
