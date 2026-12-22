"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Bot, Eye } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  type AutonomyReadinessDto,
  HARNESS_STATUS_LABELS,
  type HarnessRunDetailDto,
  type HarnessRunDto,
} from "@/lib/ai-harness";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

type HarnessRunsResponse = {
  runs: HarnessRunDto[];
  readiness: AutonomyReadinessDto;
};

export function AiTracesTab({ timeZone }: { timeZone: string }) {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [agentFilter, setAgentFilter] = useState<string>("all");

  const { data, isLoading } = useQuery<HarnessRunsResponse>({
    queryKey: ["settings", "ai-harness-runs", agentFilter],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: "50" });
      if (agentFilter !== "all") qs.set("agent", agentFilter);
      return api<HarnessRunsResponse>(`/ai-harness/runs?${qs.toString()}`);
    },
  });

  const { data: detail, isLoading: loadingDetail } = useQuery<HarnessRunDetailDto>({
    queryKey: ["settings", "ai-harness-run", selectedRunId],
    queryFn: () => api<HarnessRunDetailDto>(`/ai-harness/runs/${selectedRunId}`),
    enabled: Boolean(selectedRunId),
  });

  const runs = data?.runs ?? [];
  const readiness = data?.readiness;

  return (
    <div className="flex flex-col gap-6">
      {readiness ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>7-Day Harness Runs</CardDescription>
              <CardTitle className="font-heading text-2xl tabular-nums">{readiness.harnessRuns7d}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Completion Rate</CardDescription>
              <CardTitle className="font-heading text-2xl tabular-nums">{readiness.completedPct}%</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Prompt Cache Hit Rate</CardDescription>
              <CardTitle className="font-heading text-2xl tabular-nums">{readiness.cacheHitPct7d}%</CardTitle>
            </CardHeader>
          </Card>
        </div>
      ) : null}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle className="font-heading text-lg">AI Governance &amp; Harness Traces</CardTitle>
            <CardDescription>
              Read-only inspector of recent AI agent runs, step counts, prompt cache hits, and latency.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={agentFilter} onValueChange={setAgentFilter}>
              <SelectTrigger className="h-9 w-[190px] text-xs" aria-label="Filter by agent">
                <SelectValue placeholder="All agents" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All agents</SelectItem>
                  <SelectItem value="client_audit">client_audit</SelectItem>
                  <SelectItem value="client_agent">client_agent</SelectItem>
                  <SelectItem value="project_coordinator">project_coordinator</SelectItem>
                  <SelectItem value="client_comms">client_comms</SelectItem>
                  <SelectItem value="inbound_coordinator">inbound_coordinator</SelectItem>
                  <SelectItem value="progress_coordinator">progress_coordinator</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button asChild variant="outline">
              <Link href="/agent-inbox?tab=autopilot">
                <span>Live Autopilot Switches</span>
                <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-10">
              <Spinner />
            </div>
          ) : runs.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Bot className="size-4" />
                </EmptyMedia>
                <EmptyTitle>No AI harness runs yet</EmptyTitle>
                <EmptyDescription>
                  Agent runs triggered from proposals, call prep, or inbound email will appear here.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agent &amp; Project</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Steps</TableHead>
                  <TableHead>Tokens (Cached / In / Out)</TableHead>
                  <TableHead>Latency</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead className="text-right">Trace</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((run) => (
                  <TableRow key={run.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-medium">{run.agent}</span>
                        <span className="text-xs text-muted-foreground">
                          {run.clientId && run.clientName ? (
                            <>
                              <Link
                                href={`/clients/${run.clientId}`}
                                className="hover:underline"
                              >
                                {run.clientName}
                              </Link>
                              {" · "}
                            </>
                          ) : null}
                          {run.bookTitle ?? run.trigger} · {run.model}
                          {run.actorStaffName ? ` · ${run.actorStaffName}` : ""}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={run.status === "completed" ? "secondary" : run.status === "failed" ? "destructive" : "outline"}>
                        {HARNESS_STATUS_LABELS[run.status]}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm tabular-nums">
                      {run.stepsUsed} / {run.maxSteps}
                      {run.blockedCount > 0 ? (
                        <span className="ml-1.5 text-xs text-destructive">({run.blockedCount} blocked)</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-sm tabular-nums">
                      {run.cachedInputTokens.toLocaleString()} / {run.inputTokens.toLocaleString()} /{" "}
                      {run.outputTokens.toLocaleString()}
                      <span className="ml-1 text-xs text-muted-foreground">({run.cacheHitPct}%)</span>
                    </TableCell>
                    <TableCell className="text-sm tabular-nums">
                      {run.durationMs !== null ? `${run.durationMs} ms` : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(run.startedAt, timeZone)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Inspect trace for ${run.agent}`}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        <Eye className="size-4" aria-hidden="true" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(selectedRunId)} onOpenChange={(open) => !open && setSelectedRunId(null)}>
        <DialogContent className="max-h-[90vh] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Harness Run Trace</DialogTitle>
            <DialogDescription>
              {detail?.run ? `${detail.run.agent} · ${detail.run.model} · ${detail.run.trigger}` : "Loading trace…"}
            </DialogDescription>
          </DialogHeader>
          {loadingDetail ? (
            <div className="flex items-center justify-center py-8">
              <Spinner />
            </div>
          ) : detail ? (
            <ScrollArea className="max-h-[60vh] pr-3">
              <div className="flex flex-col gap-3">
                {detail.run.error ? (
                  <div className="rounded-md border border-destructive/40 bg-alert-surface p-3 text-sm text-destructive">
                    {detail.run.error}
                  </div>
                ) : null}
                {detail.steps.map((step) => (
                  <div key={step.id} className="flex flex-col gap-1.5 rounded-lg border bg-card p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="tabular-nums">
                          #{step.stepIndex}
                        </Badge>
                        <span className="text-sm font-medium">{step.kind}</span>
                        {step.toolName ? (
                          <span className="font-mono text-xs text-muted-foreground">{step.toolName}</span>
                        ) : null}
                        {step.verdict ? <Badge variant="secondary">{step.verdict}</Badge> : null}
                      </div>
                      {step.latencyMs !== null ? (
                        <span className="text-xs text-muted-foreground tabular-nums">{step.latencyMs} ms</span>
                      ) : null}
                    </div>
                    {step.payload ? (
                      <pre className="max-h-40 overflow-auto rounded bg-muted p-2 font-mono text-xs">
                        {JSON.stringify(step.payload, null, 2)}
                      </pre>
                    ) : null}
                  </div>
                ))}
              </div>
            </ScrollArea>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
