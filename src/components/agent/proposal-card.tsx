"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { SourceLinks } from "@/components/comments/source-links";
import { ConfirmButton } from "@/components/form-dialog";
import { FormError, SubmitButton, TextAreaField, TextField } from "@/components/form-fields";
import { ProblemBadge, ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { FLOW_LABELS, PROPOSAL_STATUS_LABELS, type ProposalDto } from "@/lib/agent";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

type Decision = { decision: "approve"; edits?: Record<string, string> } | { decision: "reject"; reason?: string };

function Decide({
  proposal,
  mode,
  onMode,
}: {
  proposal: ProposalDto;
  /** Whether the person is changing it, or saying why not. */
  mode: "edit" | "reject" | null;
  onMode: (mode: "edit" | "reject" | null) => void;
}) {
  const queryClient = useQueryClient();
  const parts = proposal.editable ?? [];
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const decide = useMutation({
    mutationFn: (body: Decision) => api(`/agent-proposals/${proposal.id}`, { method: "PATCH", body }),
    meta: { success: "Decision saved" },
    // An approval can change a project, a brief, a client, or an email.
    onSettled: () => {
      for (const key of [["agent"], ["projects"], ["clients"], ["emails"]]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
  const saving = (decision: Decision["decision"]) => decide.isPending && decide.variables.decision === decision;
  const approve = () => decide.mutate({ decision: "approve", ...(mode === "edit" ? { edits } : {}) });
  const stop = () => {
    onMode(null);
    setEdits({});
    setReason("");
    decide.reset();
  };
  const what = `${proposal.title} (${proposal.bookTitle})`;

  return (
    <div className="flex flex-col items-start gap-3">
      {mode === "edit" && (
        <FieldGroup className="gap-3">
          {parts.map((part) => {
            const props = {
              label: part.label,
              value: edits[part.key] ?? part.value,
              maxLength: part.max,
              disabled: decide.isPending,
              onChange: (value: string) => setEdits((now) => ({ ...now, [part.key]: value })),
            };
            return part.type === "text" ? (
              <TextAreaField key={part.key} {...props} />
            ) : (
              <TextField key={part.key} {...props} type={part.type === "date" ? "date" : "text"} />
            );
          })}
        </FieldGroup>
      )}
      {mode === "reject" && (
        <TextAreaField
          label="Why not?"
          hint="Optional. The agent reads this, so it does not suggest the same again."
          value={reason}
          maxLength={300}
          disabled={decide.isPending}
          onChange={setReason}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {mode === "reject" ? (
          <SubmitButton
            type="button"
            size="sm"
            variant="destructive"
            disabled={decide.isPending}
            pending={saving("reject")}
            aria-label={`Reject: ${what}`}
            onClick={() => decide.mutate({ decision: "reject", ...(reason.trim() ? { reason: reason.trim() } : {}) })}
          >
            Reject
          </SubmitButton>
        ) : proposal.kind === "client_update" ? (
          <ConfirmButton
            size="sm"
            disabled={decide.isPending}
            aria-label={`Approve: ${what}`}
            title="Mark this safe to tell the client?"
            description="It goes on the project’s timeline in your name, where it can be corrected but not erased. Clients may be told it."
            confirm="Approve"
            onConfirm={approve}
          >
            {saving("approve") && <Spinner data-icon="inline-start" aria-hidden="true" />}
            Approve
          </ConfirmButton>
        ) : (
          <SubmitButton
            type="button"
            size="sm"
            disabled={decide.isPending}
            pending={saving("approve")}
            aria-label={`Approve: ${what}`}
            onClick={approve}
          >
            Approve
          </SubmitButton>
        )}
        {mode ? (
          <Button type="button" size="sm" variant="ghost" disabled={decide.isPending} onClick={stop}>
            Back
          </Button>
        ) : (
          <>
            {parts.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={decide.isPending}
                aria-label={`Edit: ${what}`}
                onClick={() => onMode("edit")}
              >
                Edit
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={decide.isPending}
              aria-label={`Reject: ${what}`}
              onClick={() => onMode("reject")}
            >
              Reject
            </Button>
          </>
        )}
      </div>
      <FormError error={decide.error} />
    </div>
  );
}

/** One suggested change: what is there now, what was suggested, and the decision. */
export function ProposalCard({ proposal, timeZone }: { proposal: ProposalDto; timeZone: string }) {
  const { current, proposed, status } = proposal;
  const [mode, setMode] = useState<"edit" | "reject" | null>(null);
  return (
    <article className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold wrap-anywhere">{proposal.title}</h3>
        <p className="text-muted-foreground wrap-anywhere">
          <Link
            className="text-primary underline underline-offset-4"
            href={`/projects/${proposal.projectId}`}
          >
            {proposal.bookTitle}
          </Link>
          , {proposal.clientName}.{" "}
          {proposal.flow
            ? `Voice agent, ${FLOW_LABELS[proposal.flow].toLowerCase()},`
            : proposal.kind === "scope_flag" || proposal.kind === "task_suggestion"
              ? "AI review of the handoff and briefs,"
              : proposal.kind === "card_change" || proposal.kind === "card_comment" || proposal.kind === "roadmap" || proposal.ai
                ? "AI assistant,"
                : "Reminder from the CRM,"}{" "}
          {formatDateTime(proposal.createdAt, timeZone)}.
          {proposal.targetTaskId && (
            <>
              {" "}
              <Link
                className="text-primary underline underline-offset-4"
                href={`/projects/${proposal.projectId}/tasks/${proposal.targetTaskId}`}
              >
                Open card
              </Link>
              .
            </>
          )}
        </p>
      </div>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
        {current !== null && (
          <>
            <dt className="text-muted-foreground">Now</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">{current}</dd>
          </>
        )}
        <dt className="text-muted-foreground">
          {proposal.kind === "health_checkpoint" ? "Because" : "Suggested"}
        </dt>
        <dd className="wrap-anywhere whitespace-pre-wrap">{proposed}</dd>
      </dl>
      {proposal.sources && proposal.sources.length > 0 && (
        <SourceLinks projectId={proposal.projectId} sources={proposal.sources} linked />
      )}
      {proposal.caution && (
        <p>
          <ProblemBadge>Check before approving</ProblemBadge>{" "}
          <span className="text-muted-foreground">{proposal.caution}</span>
        </p>
      )}
      {status !== "pending" ? (
        <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <ToneBadge tone={status === "approved" ? "done" : "idle"}>
            {PROPOSAL_STATUS_LABELS[status]}
          </ToneBadge>
          {proposal.decidedBy && `by ${proposal.decidedBy}${proposal.edited ? ", with changes" : ""}`}
          {proposal.reason && <span className="wrap-anywhere">Why: {proposal.reason}</span>}
        </p>
      ) : proposal.canDecide ? (
        <Decide proposal={proposal} mode={mode} onMode={setMode} />
      ) : (
        <p className="text-muted-foreground">
          Waiting for the project’s PM or AM, or an admin.
        </p>
      )}
    </article>
  );
}
