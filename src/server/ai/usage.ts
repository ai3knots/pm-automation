// What the AI has cost, from what was recorded on each run. Tokens are counted; dollars only
// when the prices are given (AI_PRICES), because prices change and are the company's to set.
import { and, gte, lt, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { aiRuns } from "../../db/schema";
import { zonedTime } from "../../lib/ai-calls";
import { AI_GUARD } from "../../lib/ai-guard";
import { dateIn } from "../../lib/dates";
import { businessTimeZone } from "../time-zone";

type Env = Record<string, string | undefined>;

export type UsageRow = {
  job: string;
  model: string;
  runs: number;
  errors: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  /** US dollars, or null when no price is set for the model. */
  cost: number | null;
};

/** AI_PRICES='{"gemini-3.5-flash":{"in":0.3,"out":2.5}}': US dollars per million tokens. */
export function pricesFrom(env: Env = process.env): Record<string, { in: number; out: number }> {
  if (!env.AI_PRICES) return {};
  try {
    const parsed = JSON.parse(env.AI_PRICES) as Record<string, { in?: unknown; out?: unknown }>;
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([model, p]) =>
        typeof p?.in === "number" && typeof p?.out === "number" ? [[model, { in: p.in, out: p.out }]] : [],
      ),
    );
  } catch {
    return {};
  }
}

export async function summariseUsage(db: Db, since: Date, env: Env = process.env): Promise<UsageRow[]> {
  const prices = pricesFrom(env);
  const rows = await db
    .select({
      job: aiRuns.job,
      model: aiRuns.model,
      runs: sql<number>`count(*)::int`,
      errors: sql<number>`count(*) filter (where ${aiRuns.error} is not null)::int`,
      inputTokens: sql<number>`coalesce(sum(${aiRuns.inputTokens}), 0)::int`,
      cachedInputTokens: sql<number>`coalesce(sum(${aiRuns.cachedInputTokens}), 0)::int`,
      outputTokens: sql<number>`coalesce(sum(${aiRuns.outputTokens}), 0)::int`,
    })
    .from(aiRuns)
    .where(and(gte(aiRuns.createdAt, since)))
    .groupBy(aiRuns.job, aiRuns.model)
    .orderBy(aiRuns.job, aiRuns.model);
  return rows.map((r) => {
    const price = prices[r.model];
    return { ...r, cost: price ? (r.inputTokens * price.in + r.outputTokens * price.out) / 1_000_000 : null };
  });
}

/**
 * One model call's tokens, under the model that really answered. Used for the steps that are
 * not a job of their own (the sorting of an email, the second check of a draft), so that every
 * token is counted, and counted once.
 */
export async function recordUsage(
  db: Db,
  input: {
    job: string;
    projectId: string;
    key: string;
    model: string;
    promptVersion: string;
    tokens: { input: number | null; cachedInput?: number | null; output: number | null };
    now: Date;
  },
) {
  await db.insert(aiRuns).values({
    job: input.job,
    projectId: input.projectId,
    inputHash: input.key,
    model: input.model,
    promptVersion: input.promptVersion,
    inputTokens: input.tokens.input,
    cachedInputTokens: input.tokens.cachedInput ?? null,
    outputTokens: input.tokens.output,
    createdAt: input.now,
  });
}

/** The start and end of a YYYY-MM-DD day in the business time zone. */
export function businessDay(date: string) {
  const zone = businessTimeZone();
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { start: zonedTime(date, 0, zone), end: zonedTime(next.toISOString().slice(0, 10), 0, zone) };
}

/**
 * Tokens in and out recorded on a business day (today by default), across every job, as they
 * count towards the daily budget: cached input counts for only a share of itself.
 */
export async function tokensUsedOn(db: Db, { day, now = new Date() }: { day?: string; now?: Date } = {}) {
  const { start, end } = businessDay(day ?? dateIn(businessTimeZone(), now));
  const [row] = await db
    .select({
      fresh: sql<number>`coalesce(sum(coalesce(${aiRuns.inputTokens}, 0) + coalesce(${aiRuns.outputTokens}, 0) - coalesce(${aiRuns.cachedInputTokens}, 0)), 0)::int`,
      cached: sql<number>`coalesce(sum(${aiRuns.cachedInputTokens}), 0)::int`,
    })
    .from(aiRuns)
    .where(and(gte(aiRuns.createdAt, start), lt(aiRuns.createdAt, end)));
  return row ? row.fresh + Math.round(row.cached * AI_GUARD.cachedTokenShare) : 0;
}

/** A plain table for the terminal. */
export function formatUsage(rows: UsageRow[]) {
  if (rows.length === 0) return "No AI runs in that time.";
  const lines = rows.map((r) => {
    const pct = r.inputTokens > 0 ? Math.round((r.cachedInputTokens / r.inputTokens) * 100) : 0;
    const cached = r.cachedInputTokens > 0 ? ` (${r.cachedInputTokens} cached, ${pct}%)` : "";
    return `${r.job.padEnd(24)} ${r.model.padEnd(20)} ${String(r.runs).padStart(5)} runs ${String(r.errors).padStart(3)} errors ${String(r.inputTokens).padStart(9)} in${cached} ${String(r.outputTokens).padStart(8)} out${r.cost === null ? "" : `  $${r.cost.toFixed(4)}`}`;
  });
  const total = rows.reduce(
    (t, r) => ({
      in: t.in + r.inputTokens,
      cached: t.cached + r.cachedInputTokens,
      out: t.out + r.outputTokens,
      cost: t.cost + (r.cost ?? 0),
      priced: t.priced && r.cost !== null,
    }),
    { in: 0, cached: 0, out: 0, cost: 0, priced: true },
  );
  const totalPct = total.in > 0 ? Math.round((total.cached / total.in) * 100) : 0;
  const totalCached = total.cached > 0 ? ` (${total.cached} cached, ${totalPct}%)` : "";
  lines.push(
    `Total: ${total.in} tokens in${totalCached}, ${total.out} out${total.priced ? `, about $${total.cost.toFixed(4)}` : ". Set AI_PRICES to see dollars (US dollars per million tokens, per model)."}`,
  );
  return lines.join("\n");
}
