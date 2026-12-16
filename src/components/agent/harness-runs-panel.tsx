"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { FormError } from "@/components/form-fields";
import { ProblemBadge, ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type AutonomyReadinessDto,
  HARNESS_STATUS_LABELS,
  type HarnessRunDetailDto,
  type HarnessRunDto,
  type ReadinessStatus,
} from "@/lib/ai-harness";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

const READINESS_LABELS: Record<ReadinessStatus, string> = {
  automatic: "Automatic",
  ready: "Ready for Auto",
  observe: "Observing",
  off: "Off",
};

function StatusBadge({ status }: { status: HarnessRunDto["status"] }) {
  const label = HARNESS_STATUS_LABELS[status] ?? status;
  if (status === "failed" || status === "stopped_loop") return <ProblemBadge>{label}</ProblemBadge>;
  if (status === "completed") return <ToneBadge tone="ours">{label}</ToneBadge>;
  return <ToneBadge tone="idle">{label}</ToneBadge>;
}

function ReadinessBadge({ status }: { status: ReadinessStatus }) {
  const label = READINESS_LABELS[status];
  if (status === "automatic" || status === "ready") return <ToneBadge tone="ours">{label}</ToneBadge>;
  return <ToneBadge tone="idle">{label}</ToneBadge>;
}

function TraceDrawer({
  runId,
  timeZone,
  onClose,
}: {
  runId: string | null;
  timeZone: string;
  onClose: () => void;
}) {
  const detail = useQuery({
    queryKey: ["agent", "harness-run", runId],
    queryFn: () => api<HarnessRunDetailDto>(`/ai-harness/runs/${runId}`),
    enabled: Boolean(runId),
  });

  return (
    <Sheet open={Boolean(runId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Harness run trace</SheetTitle>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-6 text-sm">
          <FormError error={detail.error} />
          {!detail.data ? (
            <Skeleton className="h-40" />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div className="flex flex-col gap-0.5">
                  <span className="font-semibold">
                    {detail.data.run.agent}
                    {detail.data.run.bookTitle ? ` · ${detail.data.run.bookTitle}` : ""}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Trigger: {detail.data.run.trigger} · Model: {detail.data.run.model} ·{" "}
                    {formatDateTime(detail.data.run.startedAt, timeZone)}
                  </span>
                </div>
                <StatusBadge status={detail.data.run.status} />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
                <div>
                  <span className="font-medium text-foreground">Steps:</span> {detail.data.run.stepsUsed}/
                  {detail.data.run.maxSteps}
                </div>
                <div>
                  <span className="font-medium text-foreground">Tokens:</span>{" "}
                  {detail.data.run.inputTokens.toLocaleString()} in /{" "}
                  {detail.data.run.outputTokens.toLocaleString()} out
                </div>
                <div>
                  <span className="font-medium text-foreground">Cache hit:</span>{" "}
                  {detail.data.run.cacheHitPct}% ({detail.data.run.cachedInputTokens.toLocaleString()})
                </div>
                <div>
                  <span className="font-medium text-foreground">Duration:</span>{" "}
                  {detail.data.run.durationMs !== null
                    ? `${(detail.data.run.durationMs / 1000).toFixed(1)}s`
                    : "Running"}
                </div>
              </div>

              {detail.data.run.error && (
                <p className="rounded border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
                  {detail.data.run.error}
                </p>
              )}

              <ol className="flex flex-col gap-2">
                {detail.data.steps.map((step) => (
                  <li key={step.id} className="rounded border p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        <span className="text-xs text-muted-foreground">#{step.stepIndex}</span>
                        <span>{step.kind}</span>
                        {step.toolName && <code className="text-xs">{step.toolName}</code>}
                        {step.verdict && (
                          <ToneBadge tone={step.verdict === "execute" || step.verdict === "ok" ? "ours" : "idle"}>
                            {step.verdict}
                          </ToneBadge>
                        )}
                      </span>
                      {step.latencyMs !== null && (
                        <span className="text-xs text-muted-foreground">{step.latencyMs} ms</span>
                      )}
                    </div>
                    {step.payload && (
                      <details className="mt-1.5 text-xs">
                        <summary className="cursor-pointer text-muted-foreground">Payload</summary>
                        <pre className="mt-1 max-h-60 overflow-auto rounded bg-muted p-2 text-[11px]">
                          {JSON.stringify(step.payload, null, 2)}
                        </pre>
                      </details>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function HarnessRunsPanel({ timeZone }: { timeZone: string }) {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["agent", "harness-runs"],
    queryFn: () =>
      api<{ runs: HarnessRunDto[]; readiness: AutonomyReadinessDto }>("/ai-harness/runs?limit=20"),
    refetchInterval: 20_000,
  });

  if (query.isLoading) return <Skeleton className="h-32" />;
  if (query.error) return <FormError error={query.error} />;
  const data = query.data;
  if (!data) return null;

  const { runs, readiness } = data;

  return (
    <div className="flex flex-col gap-5 text-sm">
      <TraceDrawer runId={selectedRunId} timeZone={timeZone} onClose={() => setSelectedRunId(null)} />

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            Autonomy rollout readiness (last {readiness.windowDays} days)
          </span>
          <span className="text-xs text-muted-foreground">
            {readiness.harnessRuns7d} harness run{readiness.harnessRuns7d === 1 ? "" : "s"} ·{" "}
            {readiness.completedPct}% completed · {readiness.cacheHitPct7d}% prefix cache hit
          </span>
        </div>
        <ul className="divide-y border-t">
          {readiness.kinds.map((row) => (
            <li key={row.kind} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium">{row.label}</span>
                <span className="text-xs text-muted-foreground">
                  {row.note} · {row.executed7d} executed, {row.queued7d} queued, {row.dropped7d} dropped,{" "}
                  {row.failed7d} failed
                </span>
              </div>
              <ReadinessBadge status={row.readiness} />
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-col gap-2">
        <span className="font-semibold">Recent coordinator &amp; pilot runs</span>
        {runs.length === 0 ? (
          <p className="text-muted-foreground">No harness runs recorded yet.</p>
        ) : (
          <ul className="divide-y border-t">
            {runs.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{run.agent}</span>
                    {run.bookTitle && <span>({run.bookTitle})</span>}
                    <StatusBadge status={run.status} />
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {run.trigger} · {run.stepsUsed}/{run.maxSteps} steps · {run.toolCallCount} tool call
                    {run.toolCallCount === 1 ? "" : "s"}
                    {run.blockedCount > 0 ? ` (${run.blockedCount} blocked)` : ""} ·{" "}
                    {run.inputTokens.toLocaleString()} in ({run.cacheHitPct}% cached) /{" "}
                    {run.outputTokens.toLocaleString()} out
                    {run.durationMs !== null ? ` · ${(run.durationMs / 1000).toFixed(1)}s` : ""} ·{" "}
                    {formatDateTime(run.startedAt, timeZone)}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedRunId(run.id)}
                >
                  Inspect trace
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
