// Bounded multi-turn execution loop for the custom CRM AI harness with Postgres step tracing.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../../db/client";
import { aiHarnessRuns, aiHarnessSteps, aiRuns, type AiHarnessStepKind } from "../../../db/schema";
import { redactText } from "../../../lib/screen";
import {
  AiError,
  type AiProvider,
  type AiToolSpec,
  type AiTurnMessage,
  clipToLimits,
  jsonSchemaOf,
} from "../provider";
import type {
  AnyHarnessTool,
  HarnessOptions,
  HarnessResult,
  HarnessStatus,
  HarnessToolContext,
  ToolExecutionResult,
} from "./types";

const DEFAULT_MAX_STEPS = 8;
// The steps are what bounds a run. These two only stop one that has gone wrong, so they are far
// above what a long answer needs: every step reads the whole conversation again.
const DEFAULT_MAX_TOKENS = 2_000_000;
const DEFAULT_MAX_DURATION_MS = 300_000;
const DEFAULT_MAX_REPEATS = 2;

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, stableValue(v)]),
    );
  }
  return value;
}

/** Deterministic hash of (toolName, normalizedArgs) used to detect repeated tool loops. */
export function canonicalToolSignature(name: string, args: unknown): string {
  const serialized = JSON.stringify({ name, args: stableValue(args) });
  return createHash("sha256").update(serialized).digest("hex");
}

function scrubPayload(value: unknown): unknown {
  if (typeof value === "string") return redactText(value).text;
  if (Array.isArray(value)) return value.map(scrubPayload);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, scrubPayload(v)]),
    );
  }
  return value;
}

/** Runs a bounded multi-turn agent loop, persisting every step and accounting tokens in ai_runs. */
const LAST_STEP =
  "You can use no more tools. Answer now from what you have read, and say plainly what you could not check or did not get to do.";

export async function runHarness(
  db: Db,
  provider: AiProvider,
  options: HarnessOptions,
): Promise<HarnessResult> {
  if (!provider.generateTurn && !provider.generateTurnStream) {
    throw new AiError("The configured AI provider does not support multi-turn tool calls");
  }
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  const projectId = options.projectId ?? null;
  const clientId = options.clientId ?? null;
  const actorStaffId = options.actorStaffId ?? null;
  const persist = options.persist !== false;
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const maxTotalTokens = options.maxTotalTokens ?? DEFAULT_MAX_TOKENS;
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
  const maxRepeatToolCalls = options.maxRepeatToolCalls ?? DEFAULT_MAX_REPEATS;
  const startedMs = Date.now();

  const toolMap = new Map<string, AnyHarnessTool>(options.tools.map((t) => [t.name, t]));
  const toolSpecs: AiToolSpec[] = options.tools.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: jsonSchemaOf(t.schema),
  }));

  let runId: string | null = null;
  if (persist) {
    const [inserted] = await db
      .insert(aiHarnessRuns)
      .values({
        agent: options.agent,
        projectId,
        clientId,
        actorStaffId,
        trigger: options.trigger,
        triggerKey: options.triggerKey ?? null,
        model: options.model,
        promptVersion: options.promptVersion,
        status: "running",
        stepsUsed: 0,
        maxSteps,
        startedAt: now,
      })
      .returning({ id: aiHarnessRuns.id });
    runId = inserted.id;
  }

  let stepIndex = 0;
  let stepsUsed = 0;
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let status: HarnessStatus = "completed";
  let finalText = "";
  let reason: string | undefined;
  let errorMessage: string | undefined;

  const logStep = async (
    kind: AiHarnessStepKind,
    extra: {
      toolName?: string;
      callId?: string;
      verdict?: string;
      latencyMs?: number;
      payload?: Record<string, unknown>;
    } = {},
  ) => {
    if (!persist || !runId) return;
    const idx = stepIndex++;
    await db.insert(aiHarnessSteps).values({
      runId,
      stepIndex: idx,
      kind,
      toolName: extra.toolName ?? null,
      callId: extra.callId ?? null,
      verdict: extra.verdict ?? null,
      latencyMs: extra.latencyMs ?? null,
      payload: extra.payload ?? null,
    });
  };

  const messages: AiTurnMessage[] = [
    ...(options.initialMessages ?? []),
    { role: "user", text: options.initialUserMessage },
  ];
  const repeatCounts = new Map<string, number>();

  try {
    await logStep("user", { payload: { text: redactText(options.initialUserMessage).text.slice(0, 4000) } });

    while (stepsUsed < maxSteps) {
      if (Date.now() - startedMs > maxDurationMs) {
        status = "stopped_budget";
        reason = "Wall-clock duration limit reached";
        break;
      }
      if (inputTokens + outputTokens >= maxTotalTokens) {
        status = "stopped_budget";
        reason = "Per-run token budget reached";
        break;
      }

      const hookCtx = {
        db,
        runId: runId ?? "ephemeral",
        agent: options.agent,
        projectId,
        clientId,
        actorStaffId,
        stepIndex,
        now,
        env,
      };
      const decision = await options.hooks?.beforeModel?.(hookCtx);
      if (decision?.abort) {
        status = decision.status ?? "stopped_budget";
        reason = decision.reason;
        await logStep("hook_blocked", { verdict: "abort", payload: { reason: decision.reason } });
        break;
      }

      stepsUsed += 1;
      const turnStart = Date.now();
      const mustAnswer = options.answerOnLastStep === true && stepsUsed === maxSteps;
      const turnRequest = {
        model: options.model,
        system: mustAnswer ? `${options.system}\n\n${LAST_STEP}` : options.system,
        messages,
        tools: mustAnswer ? [] : toolSpecs,
        temperature: options.temperature,
      };
      let streamedAnyText = false;
      const response =
        options.onEvent && provider.generateTurnStream
          ? await provider.generateTurnStream(turnRequest, async (delta) => {
              streamedAnyText = true;
              await options.onEvent?.({ type: "text_delta", delta: redactText(delta).text });
            })
          : await provider.generateTurn!(turnRequest);
      if (options.onEvent && !streamedAnyText && response.text && response.toolCalls.length === 0) {
        await options.onEvent({ type: "text_delta", delta: redactText(response.text).text });
      }
      const turnLatency = Date.now() - turnStart;

      inputTokens += response.inputTokens ?? 0;
      cachedInputTokens += response.cachedInputTokens ?? 0;
      outputTokens += response.outputTokens ?? 0;

      await logStep("model", {
        latencyMs: turnLatency,
        payload: {
          text: response.text,
          toolCalls: response.toolCalls,
          ...(response.rawParts ? { rawParts: response.rawParts } : {}),
        },
      });
      await options.hooks?.afterModel?.(hookCtx, response);

      messages.push({
        role: "model",
        text: response.text,
        toolCalls: response.toolCalls,
        ...(response.rawParts ? { rawParts: response.rawParts } : {}),
      });

      if (response.toolCalls.length === 0) {
        status = "completed";
        finalText = response.text;
        break;
      }

      const toolResults: { id: string; name: string; output?: Record<string, unknown>; error?: string }[] = [];
      let loopStopped = false;

      for (const call of response.toolCalls) {
        const sig = canonicalToolSignature(call.name, call.args);
        const count = (repeatCounts.get(sig) ?? 0) + 1;
        repeatCounts.set(sig, count);
        if (count > maxRepeatToolCalls) {
          status = "stopped_loop";
          reason = `Repeated identical tool call "${call.name}" more than ${maxRepeatToolCalls} times`;
          await logStep("error", { toolName: call.name, callId: call.id, payload: { reason } });
          loopStopped = true;
          break;
        }

        const tool = toolMap.get(call.name);
        if (!tool) {
          const err = `Unknown tool: ${call.name}`;
          await logStep("tool_result", { toolName: call.name, callId: call.id, verdict: "error", payload: { error: err } });
          toolResults.push({ id: call.id, name: call.name, error: err });
          continue;
        }

        const clipped = clipToLimits(
          call.args,
          z.toJSONSchema(tool.schema, { target: "draft-7" }) as Parameters<typeof clipToLimits>[1],
        );
        const parsed = tool.schema.safeParse(clipped);
        if (!parsed.success) {
          const err = `Invalid arguments: ${parsed.error.issues
            .slice(0, 3)
            .map((i) => `${i.path.join(".") || "args"}: ${i.message}`)
            .join("; ")}`;
          await logStep("tool_result", { toolName: call.name, callId: call.id, verdict: "error", payload: { error: err } });
          toolResults.push({ id: call.id, name: call.name, error: err });
          continue;
        }

        await logStep("tool_call", {
          toolName: call.name,
          callId: call.id,
          payload: { args: scrubPayload(parsed.data) },
        });

        const toolCtx: HarnessToolContext = {
          db,
          runId: runId ?? "ephemeral",
          agent: options.agent,
          projectId,
          clientId,
          actorStaffId,
          stepIndex,
          now,
          env,
        };

        await options.onEvent?.({ type: "tool_start", tool: call.name, callId: call.id });

        const blocked = await options.hooks?.beforeTool?.(toolCtx, tool, parsed.data as Record<string, unknown>);
        if (blocked) {
          await logStep("hook_blocked", {
            toolName: call.name,
            callId: call.id,
            verdict: blocked.verdict ?? "blocked",
            payload: scrubPayload(blocked) as Record<string, unknown>,
          });
          await options.onEvent?.({ type: "tool_end", tool: call.name, callId: call.id, ok: false });
          toolResults.push({
            id: call.id,
            name: call.name,
            ...(blocked.error ? { error: blocked.error } : { output: blocked.output ?? {} }),
          });
          continue;
        }

        const execStart = Date.now();
        let result: ToolExecutionResult;
        try {
          result = await tool.execute(toolCtx, parsed.data);
        } catch (err) {
          result = { ok: false, verdict: "error", error: err instanceof Error ? err.message : String(err) };
        }
        const execLatency = Date.now() - execStart;

        await logStep("tool_result", {
          toolName: call.name,
          callId: call.id,
          verdict: result.verdict ?? (result.ok ? "ok" : "error"),
          latencyMs: execLatency,
          payload: scrubPayload(result) as Record<string, unknown>,
        });
        await options.hooks?.afterTool?.(toolCtx, tool, parsed.data as Record<string, unknown>, result);
        await options.onEvent?.({ type: "tool_end", tool: call.name, callId: call.id, ok: result.ok });

        toolResults.push({
          id: call.id,
          name: call.name,
          ...(result.error ? { error: result.error } : { output: result.output ?? {} }),
        });
      }

      if (loopStopped) break;
      messages.push({ role: "tool", results: toolResults });
    }

    if (status === "completed" && stepsUsed >= maxSteps && finalText === "" && messages.at(-1)?.role === "tool") {
      status = "stopped_max_steps";
      reason = `Reached max steps (${maxSteps})`;
    }
  } catch (err) {
    status = "failed";
    errorMessage = err instanceof Error ? err.message : String(err);
    await logStep("error", { payload: { error: errorMessage.slice(0, 500) } }).catch(() => {});
    await options.onEvent?.({ type: "error", error: errorMessage });
  } finally {
    if (persist && runId) {
      await db
        .update(aiHarnessRuns)
        .set({
          status,
          stepsUsed,
          inputTokens,
          cachedInputTokens,
          outputTokens,
          finalOutput: finalText || reason ? { text: finalText, ...(reason ? { reason } : {}) } : null,
          error: errorMessage ? errorMessage.slice(0, 500) : null,
          finishedAt: new Date(),
        })
        .where(eq(aiHarnessRuns.id, runId))
        .catch(() => {});

      if (inputTokens > 0 || outputTokens > 0 || errorMessage) {
        await db
          .insert(aiRuns)
          .values({
            job: `harness:${options.agent}`,
            projectId,
            inputHash: options.triggerKey ?? runId,
            model: options.model,
            promptVersion: options.promptVersion,
            inputTokens,
            cachedInputTokens,
            outputTokens,
            result: finalText || reason ? { status, stepsUsed, text: finalText.slice(0, 500) } : null,
            error: errorMessage ? errorMessage.slice(0, 500) : null,
            createdAt: now,
          })
          .catch(() => {});
      }
    }
  }

  if (status !== "failed") {
    await options.onEvent?.({ type: "done", runId, status, text: finalText });
  }

  return {
    runId,
    status,
    text: finalText,
    stepsUsed,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    ...(reason ? { reason } : {}),
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}
