"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ProblemBadge, ToneBadge } from "@/components/status";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type AgentEventDto,
  type AgentSessionDetailDto,
  type AgentSessionDto,
  END_REASON_LABELS,
  EVENT_LABELS,
  FLOW_LABELS,
  MODE_LABELS,
} from "@/lib/agent";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

import { CallReportView } from "./call-report";
import { ProposalCard } from "./proposal-card";

export function EventList({ events, timeZone }: { events: AgentEventDto[]; timeZone: string }) {
  return (
    <ol className="flex flex-col gap-2 text-sm">
      {events.map((event) => (
        <li key={event.id} className="flex flex-col items-start gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            {EVENT_LABELS[event.tool] ?? event.tool}
            {event.outcome === "refused" && <ProblemBadge>Refused</ProblemBadge>}
          </span>
          <span className="text-xs wrap-anywhere text-muted-foreground">
            {formatDateTime(event.createdAt, timeZone)}
            {event.detail && `. ${event.detail}`}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function CallDetail({ id, timeZone }: { id: string; timeZone: string }) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ["agent", "session", id],
    queryFn: () => api<AgentSessionDetailDto>(`/agent-sessions/${id}`),
  });
  const change = useMutation({
    mutationFn: (action: "stop" | "delete_transcript") =>
      api(`/agent-sessions/${id}`, { method: "PATCH", body: { action } }),
    meta: { success: "Done" },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["agent"] }),
  });

  if (!detail.data) {
    return detail.error ? <FormError error={detail.error} /> : <Skeleton className="h-40" />;
  }
  const { session, events, proposals, transcript, report } = detail.data;

  return (
    <div className="flex flex-col gap-5">
      <FormError error={detail.error ?? change.error} />
      {session.live && (
        <ConfirmButton
          variant="outline"
          size="sm"
          className="self-start"
          disabled={change.isPending}
          title="Stop this call’s access?"
          description="The agent can do nothing more on this call."
          confirm="Stop"
          onConfirm={() => change.mutate("stop")}
        >
          Stop this call
        </ConfirmButton>
      )}
      {report && <CallReportView report={report} />}
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">What it did</h3>
        <EventList events={events} timeZone={timeZone} />
      </section>
      {proposals.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">What it suggested</h3>
          <ul className="divide-y">
            {proposals.map((proposal) => (
              <li key={proposal.id} className="py-4 first:pt-0 last:pb-0">
                <ProposalCard proposal={proposal} timeZone={timeZone} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="flex flex-col items-start gap-2">
        <h3 className="font-semibold">Transcript</h3>
        {transcript ? (
          <>
            <ol className="flex flex-col gap-2 text-sm">
              {transcript.map((line, index) => (
                <li key={index} className="wrap-anywhere">
                  <span className="font-semibold">
                    {line.speaker === "agent" ? "Agent" : "Caller"}:
                  </span>{" "}
                  {line.text}
                </li>
              ))}
            </ol>
            <ConfirmButton
              variant="outline"
              size="sm"
              disabled={change.isPending}
              title="Delete this transcript?"
              description="It cannot be brought back. The record of what the agent did stays."
              confirm="Delete"
              onConfirm={() => change.mutate("delete_transcript")}
            >
              Delete transcript
            </ConfirmButton>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No transcript is kept for this call.</p>
        )}
      </section>
    </div>
  );
}

function summary(session: AgentSessionDto) {
  const parts = [`${session.calls} tool ${session.calls === 1 ? "call" : "calls"}`];
  if (session.refused > 0) parts.push(`${session.refused} refused`);
  if (session.pending > 0) parts.push(`${session.pending} waiting for approval`);
  return `${parts.join(". ")}.`;
}

export function CallList({ sessions, timeZone }: { sessions: AgentSessionDto[]; timeZone: string }) {
  return (
    <ul className="divide-y text-sm">
      {sessions.map((session) => (
        <li
          key={session.id}
          className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
        >
          <div className="flex min-w-0 flex-1 basis-60 flex-col items-start gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{FLOW_LABELS[session.flow]}</span>
              {session.live ? (
                <ToneBadge tone="ours">In progress</ToneBadge>
              ) : (
                <ToneBadge tone="idle">
                  {session.endReason ? END_REASON_LABELS[session.endReason] : "Ran out of time"}
                </ToneBadge>
              )}
            </span>
            <span className="wrap-anywhere">
              {session.bookTitle}, {session.clientName}
            </span>
            <span className="text-muted-foreground">
              {MODE_LABELS[session.mode]}
              {session.startedBy && `, started by ${session.startedBy}`},{" "}
              {formatDateTime(session.startedAt, timeZone)}
            </span>
            <span className="text-muted-foreground">{summary(session)}</span>
          </div>
          <FormDialog
            title={`${FLOW_LABELS[session.flow]}: ${session.bookTitle}`}
            trigger="Details"
            variant="outline"
            size="sm"
            side
            wide
          >
            {() => <CallDetail id={session.id} timeZone={timeZone} />}
          </FormDialog>
        </li>
      ))}
    </ul>
  );
}
