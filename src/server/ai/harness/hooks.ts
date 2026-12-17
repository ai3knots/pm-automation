// Composable lifecycle hooks for the AI harness, enforcing hands-off, daily budget, and autopilot policy.
import type { Db } from "../../../db/client";
import { dailyTokenBudget } from "../../../lib/ai-guard";
import { autonomyFor, getModes, isHandsOff } from "../autopilot";
import { tokensUsedOn } from "../usage";
import type { HarnessEnv, HarnessHooks } from "./types";

/** Chains multiple HarnessHooks in order; the first short-circuit decision wins. */
export function composeHooks(...hooks: (HarnessHooks | undefined)[]): HarnessHooks {
  const active = hooks.filter((h): h is HarnessHooks => Boolean(h));
  return {
    async beforeModel(ctx) {
      for (const h of active) {
        const decision = await h.beforeModel?.(ctx);
        if (decision) return decision;
      }
    },
    async afterModel(ctx, response) {
      for (const h of active) {
        await h.afterModel?.(ctx, response);
      }
    },
    async beforeTool(ctx, tool, args) {
      for (const h of active) {
        const result = await h.beforeTool?.(ctx, tool, args);
        if (result) return result;
      }
    },
    async afterTool(ctx, tool, args, result) {
      for (const h of active) {
        await h.afterTool?.(ctx, tool, args, result);
      }
    },
  };
}

/**
 * Deterministic policy middleware wrapping every harness run:
 * - beforeModel: stops on per-project hands-off or exhausted daily token budget.
 * - beforeTool: blocks write tools whose AutopilotKind is switched "off" by an admin.
 */
export function policyHooks(
  db: Db,
  options: { env?: HarnessEnv; now?: Date; checkDailyBudget?: boolean; respectHandsOff?: boolean } = {},
): HarnessHooks {
  return {
    async beforeModel(ctx) {
      const env = options.env ?? ctx.env;
      const now = options.now ?? ctx.now;
      if (options.respectHandsOff !== false && ctx.projectId && (await isHandsOff(db, ctx.projectId))) {
        return {
          abort: true,
          status: "stopped_budget",
          reason: "This book is marked hands-off for the AI",
        };
      }
      if (options.checkDailyBudget !== false) {
        const used = await tokensUsedOn(db, { now });
        if (used >= dailyTokenBudget(env)) {
          return {
            abort: true,
            status: "stopped_budget",
            reason: "The daily AI token budget has been reached",
          };
        }
      }
    },

    async beforeTool(ctx, tool) {
      if (tool.access !== "write" || !tool.autopilotKind) return;
      const env = options.env ?? ctx.env;
      if (ctx.projectId) {
        const { mode, why } = await autonomyFor(db, tool.autopilotKind, ctx.projectId, env);
        if (mode === "off") {
          return {
            ok: false,
            verdict: "drop",
            error: why || "This action kind is switched off by admin policy",
          };
        }
        return;
      }
      const modes = await getModes(db);
      if (modes[tool.autopilotKind] === "off") {
        return {
          ok: false,
          verdict: "drop",
          error: "This action kind is switched off by admin policy",
        };
      }
    },
  };
}

/** Deterministic read-only guard that blocks any write tool before execution. */
export function readOnlyHooks(reason = "This agent mode is strictly read-only"): HarnessHooks {
  return {
    async beforeTool(_ctx, tool) {
      if (tool.access !== "read") {
        return {
          ok: false,
          verdict: "blocked",
          error: reason,
        };
      }
    },
  };
}
