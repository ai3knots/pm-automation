"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gift, TriangleAlert } from "lucide-react";

import { FormDialog } from "@/components/form-dialog";
import { FormError, SelectField } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { ProblemBadge, ToneBadge } from "@/components/status";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import {
  type ComplimentaryDto,
  DECISION_CHANNEL_LABELS,
  describeRounds,
  REVISION_PATHS,
  REVISION_PATH_LABELS,
  type RevisionRoundDto,
  type RevisionsDto,
  type StaffDeliverableDto,
} from "@/lib/domain";

import { ApproveComplimentaryForm, WithdrawComplimentaryForm } from "./complimentary-forms";
import { RoundItems } from "./round-items";
import { RoundMeter } from "./round-meter";

function Complimentary({
  entry,
  canWithdraw,
  timeZone,
}: {
  entry: ComplimentaryDto;
  canWithdraw: boolean;
  timeZone: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md bg-done-surface px-3 py-2 text-sm">
      <span className="min-w-0 grow basis-56 wrap-anywhere">
        <span className="font-semibold">No charge</span>, approved by {entry.approvedBy} on{" "}
        {formatDateTime(entry.approvedAt, timeZone)}: {entry.note}
      </span>
      {canWithdraw && (
        <FormDialog title="Withdraw complimentary approval" trigger="Withdraw" variant="ghost" size="sm">
          {(close) => <WithdrawComplimentaryForm id={entry.id} onDone={close} />}
        </FormDialog>
      )}
    </div>
  );
}

function Round({
  round,
  deliverableId,
  canApprove,
  timeZone,
}: {
  round: RevisionRoundDto;
  deliverableId: string;
  canApprove: boolean;
  timeZone: string;
}) {
  return (
    <li aria-label={`Round ${round.round}`} className="flex flex-col gap-3 rounded-lg border p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-heading font-semibold">Round {round.round}</span>
        {round.complimentary ? (
          <ToneBadge tone="done" icon={Gift}>
            Complimentary
          </ToneBadge>
        ) : (
          round.beyondAllowance && <ProblemBadge>Beyond allowance</ProblemBadge>
        )}
        {!round.complimentary && canApprove && (
          <span className="ml-auto">
            <FormDialog
              title={`Round ${round.round} as complimentary`}
              trigger="Make complimentary"
              variant="ghost"
              size="sm"
            >
              {(close) => (
                <ApproveComplimentaryForm
                  deliverableId={deliverableId}
                  roundEventId={round.eventId}
                  onDone={close}
                />
              )}
            </FormDialog>
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        On version {round.versionNumber}, by {DECISION_CHANNEL_LABELS[round.channel].toLowerCase()},{" "}
        {formatDateTime(round.saidAt, timeZone)}
      </p>
      {round.complimentary && (
        <Complimentary entry={round.complimentary} canWithdraw={canApprove} timeZone={timeZone} />
      )}
      <RoundItems round={round} />
    </li>
  );
}

export function RevisionsSection({
  deliverable,
  initialRevisions,
  timeZone,
}: {
  deliverable: StaffDeliverableDto;
  initialRevisions: RevisionsDto;
  timeZone: string;
}) {
  const { id, projectId } = deliverable;
  const queryClient = useQueryClient();
  const revisions = useQuery({
    queryKey: ["projects", projectId, "revisions", id],
    queryFn: () => api<RevisionsDto>(`/deliverables/${id}/revisions`),
    initialData: initialRevisions,
  });
  const choosePath = useMutation({
    mutationFn: (revisionPath: string) =>
      api(`/deliverables/${id}`, {
        method: "PATCH",
        body: { revisionPath: revisionPath || null },
      }),
    meta: { success: "Revision path saved" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const { summary, rounds, otherComplimentary, canApproveComplimentary, canChoosePath, path } =
    revisions.data;

  return (
    <Section
      title="Revision rounds"
      description={`${describeRounds(summary)}${summary.source ? ` (${summary.source})` : ""}. Staff only.`}
      actions={
        canApproveComplimentary && (
          <FormDialog title="Record complimentary work" variant="outline" size="sm">
            {(close) => <ApproveComplimentaryForm deliverableId={id} onDone={close} />}
          </FormDialog>
        )
      }
    >
      <RoundMeter rounds={summary} />
      <FormError error={revisions.error ?? choosePath.error} />
      {summary.over > 0 && (
        <Alert variant="destructive" className="border-destructive/30 bg-alert-surface">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>
            {summary.over} round{summary.over === 1 ? "" : "s"} beyond the allowance. Nothing is
            blocked: the Account Manager decides how to handle it.
          </AlertTitle>
        </Alert>
      )}

      {canChoosePath && (
        <div className="max-w-sm">
          <SelectField
            label="Client’s revision path after the editorial review"
            hint="Saved as soon as you choose."
            noneLabel="Not chosen yet"
            disabled={choosePath.isPending}
            options={REVISION_PATHS.map((value) => ({ value, label: REVISION_PATH_LABELS[value] }))}
            value={path ?? ""}
            onChange={(value) => choosePath.mutate(value)}
          />
        </div>
      )}

      {rounds.length === 0 ? (
        <p className="text-muted-foreground">The client has not asked for changes.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {rounds.map((round) => (
            <Round
              key={round.eventId}
              round={round}
              deliverableId={id}
              canApprove={canApproveComplimentary}
              timeZone={timeZone}
            />
          ))}
        </ol>
      )}

      {otherComplimentary.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Other complimentary work</h3>
          {otherComplimentary.map((entry) => (
            <Complimentary
              key={entry.id}
              entry={entry}
              canWithdraw={canApproveComplimentary}
              timeZone={timeZone}
            />
          ))}
        </div>
      )}
    </Section>
  );
}
