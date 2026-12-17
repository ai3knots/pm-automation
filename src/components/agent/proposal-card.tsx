"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";

import { SourceLinks } from "@/components/comments/source-links";
import { ConfirmButton } from "@/components/form-dialog";
import { FormError, SubmitButton } from "@/components/form-fields";
import { ProblemBadge, ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { FLOW_LABELS, PROPOSAL_STATUS_LABELS, type ProposalDto } from "@/lib/agent";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

type Decision = "approve" | "reject";

function Decide({ proposal }: { proposal: ProposalDto }) {
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: (decision: Decision) =>
      api(`/agent-proposals/${proposal.id}`, { method: "PATCH", body: { decision } }),
    meta: { success: "Decision saved" },
    // An approval can change a project, a brief, a client, or an email.
    onSettled: () => {
      for (const key of [["agent"], ["projects"], ["clients"], ["emails"]]) {
        queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
  const saving = (decision: Decision) => decide.isPending && decide.variables === decision;
  const what = `${proposal.title} (${proposal.bookTitle})`;

  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap gap-2">
        {proposal.kind === "client_update" ? (
          <ConfirmButton
            size="sm"
            disabled={decide.isPending}
            aria-label={`Approve: ${what}`}
            title="Mark this safe to tell the client?"
            description="It goes on the project’s timeline in your name, where it can be corrected but not erased. Clients may be told it."
            confirm="Approve"
            onConfirm={() => decide.mutate("approve")}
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
            onClick={() => decide.mutate("approve")}
          >
            Approve
          </SubmitButton>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={decide.isPending}
          aria-label={`Reject: ${what}`}
          onClick={() => decide.mutate("reject")}
        >
          {saving("reject") && <Spinner data-icon="inline-start" aria-hidden="true" />}
          Reject
        </Button>
      </div>
      <FormError error={decide.error} />
    </div>
  );
}

/** One suggested change: what is there now, what was suggested, and the decision. */
export function ProposalCard({ proposal, timeZone }: { proposal: ProposalDto; timeZone: string }) {
  const { current, proposed, status } = proposal;
  return (
    <li className="flex flex-col gap-3 py-4 text-sm first:pt-0 last:pb-0">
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
              : proposal.kind === "card_change" || proposal.kind === "card_comment"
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
          {proposal.decidedBy && `by ${proposal.decidedBy}`}
        </p>
      ) : proposal.canDecide ? (
        <Decide proposal={proposal} />
      ) : (
        <p className="text-muted-foreground">
          Waiting for the project’s PM or AM, or an admin.
        </p>
      )}
    </li>
  );
}
