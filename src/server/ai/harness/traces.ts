// Observability queries for ai_harness_runs, ai_harness_steps, and 7-day autonomy readiness.
import { and, asc, desc, eq, gte, inArray, notInArray, sql } from "drizzle-orm";

import type { Db } from "../../../db/client";
import {
  aiActions,
  aiHarnessRuns,
  aiHarnessSteps,
  clients,
  projects,
  staffUsers,
} from "../../../db/schema";
import { AUTOPILOT_KINDS, AUTOPILOT_LABELS } from "../../../lib/ai-autopilot";
import type {
  AutonomyReadinessDto,
  AutonomyReadinessRow,
  HarnessRunDetailDto,
  HarnessRunDto,
  ReadinessStatus,
} from "../../../lib/ai-harness";
import { AppError } from "../../errors";
import { parseId } from "../../validation";
import { getModes } from "../autopilot";

const READINESS_WINDOW_DAYS = 7;
const READY_MIN_CLEAN_ACTIONS = 5;

function toRunDto(
  row: typeof aiHarnessRuns.$inferSelect,
  meta: {
    bookTitle: string | null;
    clientName: string | null;
    actorStaffName: string | null;
  },
  counts: { toolCallCount: number; blockedCount: number },
): HarnessRunDto {
  const cacheHitPct =
    row.inputTokens > 0 ? Math.round((row.cachedInputTokens / row.inputTokens) * 100) : 0;
  const durationMs =
    row.finishedAt ? Math.max(0, row.finishedAt.getTime() - row.startedAt.getTime()) : null;
  return {
    id: row.id,
    agent: row.agent,
    projectId: row.projectId,
    bookTitle: meta.bookTitle,
    clientId: row.clientId,
    clientName: meta.clientName,
    actorStaffId: row.actorStaffId,
    actorStaffName: meta.actorStaffName,
    trigger: row.trigger,
    model: row.model,
    promptVersion: row.promptVersion,
    status: row.status,
    stepsUsed: row.stepsUsed,
    maxSteps: row.maxSteps,
    inputTokens: row.inputTokens,
    cachedInputTokens: row.cachedInputTokens,
    outputTokens: row.outputTokens,
    cacheHitPct,
    toolCallCount: counts.toolCallCount,
    blockedCount: counts.blockedCount,
    durationMs,
    error: row.error,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

/** Lists recent AI harness runs with aggregated tool-call & policy-block counts. */
export async function listHarnessRuns(
  db: Db,
  options: { limit?: number; projectId?: string; clientId?: string; agent?: string } = {},
): Promise<HarnessRunDto[]> {
  const limit = Math.min(Math.max(1, options.limit ?? 25), 100);
  const filters = [];
  if (options.projectId) filters.push(eq(aiHarnessRuns.projectId, parseId(options.projectId)));
  if (options.clientId) filters.push(eq(aiHarnessRuns.clientId, parseId(options.clientId)));
  if (options.agent && options.agent.trim()) {
    const cleanAgent = options.agent.trim();
    filters.push(
      cleanAgent === "client_audit"
        ? inArray(aiHarnessRuns.agent, ["client_audit", "qa_assistant"])
        : eq(aiHarnessRuns.agent, cleanAgent),
    );
  }

  const rows = await db
    .select({
      run: aiHarnessRuns,
      bookTitle: projects.bookTitle,
      clientName: clients.name,
      actorStaffName: staffUsers.name,
    })
    .from(aiHarnessRuns)
    .leftJoin(projects, eq(aiHarnessRuns.projectId, projects.id))
    .leftJoin(clients, eq(aiHarnessRuns.clientId, clients.id))
    .leftJoin(staffUsers, eq(aiHarnessRuns.actorStaffId, staffUsers.id))
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(aiHarnessRuns.startedAt))
    .limit(limit);

  if (rows.length === 0) return [];
  const runIds = rows.map((r) => r.run.id);
  const stepCounts = await db
    .select({
      runId: aiHarnessSteps.runId,
      toolCallCount: sql<number>`count(*) filter (where ${aiHarnessSteps.kind} = 'tool_call')::int`,
      blockedCount: sql<number>`count(*) filter (where ${aiHarnessSteps.kind} = 'hook_blocked')::int`,
    })
    .from(aiHarnessSteps)
    .where(inArray(aiHarnessSteps.runId, runIds))
    .groupBy(aiHarnessSteps.runId);

  const countMap = new Map(stepCounts.map((c) => [c.runId, c]));
  return rows.map(({ run, bookTitle, clientName, actorStaffName }) => {
    const counts = countMap.get(run.id) ?? { toolCallCount: 0, blockedCount: 0 };
    return toRunDto(
      run,
      {
        bookTitle: bookTitle ?? null,
        clientName: clientName ?? null,
        actorStaffName: actorStaffName ?? null,
      },
      counts,
    );
  });
}

/** Loads a single harness run and all of its ordered execution steps. */
export async function getHarnessRunDetail(db: Db, runId: string): Promise<HarnessRunDetailDto> {
  const id = parseId(runId);
  const [row] = await db
    .select({
      run: aiHarnessRuns,
      bookTitle: projects.bookTitle,
      clientName: clients.name,
      actorStaffName: staffUsers.name,
    })
    .from(aiHarnessRuns)
    .leftJoin(projects, eq(aiHarnessRuns.projectId, projects.id))
    .leftJoin(clients, eq(aiHarnessRuns.clientId, clients.id))
    .leftJoin(staffUsers, eq(aiHarnessRuns.actorStaffId, staffUsers.id))
    .where(eq(aiHarnessRuns.id, id));
  if (!row) throw new AppError(404, "Harness run not found");

  const steps = await db
    .select()
    .from(aiHarnessSteps)
    .where(eq(aiHarnessSteps.runId, id))
    .orderBy(asc(aiHarnessSteps.stepIndex));

  const toolCallCount = steps.filter((s) => s.kind === "tool_call").length;
  const blockedCount = steps.filter((s) => s.kind === "hook_blocked").length;

  return {
    run: {
      ...toRunDto(
        row.run,
        {
          bookTitle: row.bookTitle ?? null,
          clientName: row.clientName ?? null,
          actorStaffName: row.actorStaffName ?? null,
        },
        { toolCallCount, blockedCount },
      ),
      finalOutput: row.run.finalOutput ?? null,
    },
    steps: steps.map((s) => ({
      id: s.id,
      stepIndex: s.stepIndex,
      kind: s.kind,
      toolName: s.toolName,
      callId: s.callId,
      verdict: s.verdict,
      latencyMs: s.latencyMs,
      payload: s.payload ?? null,
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

/** Computes 7-day harness reliability, cache efficiency, and per-kind autonomy rollout readiness. */
export async function getAutonomyReadiness(db: Db, now = new Date()): Promise<AutonomyReadinessDto> {
  const since = new Date(now.getTime() - READINESS_WINDOW_DAYS * 86_400_000);
  const modes = await getModes(db);

  const [runAgg] = await db
    .select({
      total: sql<number>`count(*)::int`,
      completed: sql<number>`count(*) filter (where ${aiHarnessRuns.status} = 'completed')::int`,
      inputTokens: sql<number>`coalesce(sum(${aiHarnessRuns.inputTokens}), 0)::int`,
      cachedTokens: sql<number>`coalesce(sum(${aiHarnessRuns.cachedInputTokens}), 0)::int`,
    })
    .from(aiHarnessRuns)
    .where(
      and(
        gte(aiHarnessRuns.startedAt, since),
        notInArray(aiHarnessRuns.agent, ["client_audit", "qa_assistant"]),
      ),
    );

  const [auditAgg] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(aiHarnessRuns)
    .where(
      and(
        gte(aiHarnessRuns.startedAt, since),
        inArray(aiHarnessRuns.agent, ["client_audit", "qa_assistant"]),
      ),
    );

  const actionRows = await db
    .select({
      kind: aiActions.kind,
      decision: aiActions.decision,
      n: sql<number>`count(*)::int`,
    })
    .from(aiActions)
    .where(gte(aiActions.createdAt, since))
    .groupBy(aiActions.kind, aiActions.decision);

  const countFor = (kind: string, decision: string) =>
    actionRows.find((r) => r.kind === kind && r.decision === decision)?.n ?? 0;

  const kinds: AutonomyReadinessRow[] = AUTOPILOT_KINDS.map((kind) => {
    const mode = modes[kind];
    const executed7d = countFor(kind, "executed");
    const queued7d = countFor(kind, "queued");
    const dropped7d = countFor(kind, "dropped");
    const failed7d = countFor(kind, "failed");
    const clean = executed7d + queued7d;

    let readiness: ReadinessStatus;
    let note: string;
    if (mode === "off") {
      readiness = "off";
      note = "Switched off by admin";
    } else if (mode === "auto") {
      readiness = "automatic";
      note = failed7d > 0 ? `${failed7d} failure(s) in last 7d` : "Running in Automatic mode";
    } else if (clean >= READY_MIN_CLEAN_ACTIONS && failed7d === 0 && dropped7d === 0) {
      readiness = "ready";
      note = `${clean} clean suggestions in last 7d with 0 failures or drops`;
    } else {
      readiness = "observe";
      note =
        failed7d > 0 || dropped7d > 0
          ? `${dropped7d} dropped, ${failed7d} failed — keep in Suggest`
          : `${clean}/${READY_MIN_CLEAN_ACTIONS} clean runs observed`;
    }

    return {
      kind,
      label: AUTOPILOT_LABELS[kind],
      mode,
      executed7d,
      queued7d,
      dropped7d,
      failed7d,
      readiness,
      note,
    };
  });

  const total = runAgg?.total ?? 0;
  const completed = runAgg?.completed ?? 0;
  const totalInput = runAgg?.inputTokens ?? 0;
  const totalCached = runAgg?.cachedTokens ?? 0;

  return {
    windowDays: READINESS_WINDOW_DAYS,
    harnessRuns7d: total,
    interactiveAuditRuns7d: auditAgg?.total ?? 0,
    completedPct: total > 0 ? Math.round((completed / total) * 100) : 0,
    totalInputTokens7d: totalInput,
    totalCachedTokens7d: totalCached,
    cacheHitPct7d: totalInput > 0 ? Math.round((totalCached / totalInput) * 100) : 0,
    kinds,
  };
}
