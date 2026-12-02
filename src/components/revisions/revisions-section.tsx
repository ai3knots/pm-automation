"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { FormDialog } from "@/components/form-dialog";
import { FormError, SelectField } from "@/components/form-fields";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import {
  type ComplimentaryDto,
  DECISION_CHANNEL_LABELS,
  describeRounds,
  REVISION_PATHS,
  REVISION_PATH_LABELS,
  type RevisionsDto,
  type StaffDeliverableDto,
} from "@/lib/domain";

import { ApproveComplimentaryForm, WithdrawComplimentaryForm } from "./complimentary-forms";
import { RoundItems } from "./round-items";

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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const { summary, rounds, otherComplimentary, canApproveComplimentary, canChoosePath, path } =
    revisions.data;

  const complimentary = (entry: ComplimentaryDto) => (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>
        <span className="font-medium">Complimentary</span>, approved by {entry.approvedBy} on{" "}
        {formatDateTime(entry.approvedAt, timeZone)}: {entry.note}
      </span>
      {canApproveComplimentary && (
        <FormDialog title="Withdraw complimentary approval" trigger="Withdraw" variant="ghost" size="sm">
          {(close) => <WithdrawComplimentaryForm id={entry.id} onDone={close} />}
        </FormDialog>
      )}
    </div>
  );

  return (
    <section aria-label="Revision rounds" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Revision rounds</h3>
          <p className="text-sm text-muted-foreground">
            {describeRounds(summary)}
            {summary.source && ` (${summary.source})`}. Staff only.
          </p>
        </div>
        {canApproveComplimentary && (
          <FormDialog title="Record complimentary work" variant="outline" size="sm">
            {(close) => <ApproveComplimentaryForm deliverableId={id} onDone={close} />}
          </FormDialog>
        )}
      </div>
      <FormError error={revisions.error ?? choosePath.error} />
      {summary.over > 0 && (
        <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
          {summary.over} round{summary.over === 1 ? "" : "s"} beyond the allowance. Nothing is
          blocked: the Account Manager decides how to handle it.
        </p>
      )}

      {canChoosePath && (
        <div className="max-w-sm">
          <SelectField
            label="Client's revision path after the editorial review"
            noneLabel="Not chosen yet"
            options={REVISION_PATHS.map((value) => ({ value, label: REVISION_PATH_LABELS[value] }))}
            value={path ?? ""}
            onChange={(value) => choosePath.mutate(value)}
          />
        </div>
      )}

      {rounds.length === 0 ? (
        <p className="text-muted-foreground">The client has not asked for changes.</p>
      ) : (
        <ol className="grid gap-3">
          {rounds.map((round) => (
            <li
              key={round.eventId}
              aria-label={`Round ${round.round}`}
              className="grid gap-2 rounded-lg border p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Round {round.round}</span>
                <span className="text-sm text-muted-foreground">
                  on version {round.versionNumber},{" "}
                  {DECISION_CHANNEL_LABELS[round.channel].toLowerCase()},{" "}
                  {formatDateTime(round.saidAt, timeZone)}
                </span>
                {round.beyondAllowance && (
                  <Badge variant={round.complimentary ? "outline" : "destructive"}>
                    Beyond allowance
                  </Badge>
                )}
                {!round.complimentary && canApproveComplimentary && (
                  <span className="ml-auto">
                    <FormDialog
                      title={`Round ${round.round} as complimentary`}
                      trigger="Make complimentary"
                      variant="ghost"
                      size="sm"
                    >
                      {(close) => (
                        <ApproveComplimentaryForm
                          deliverableId={id}
                          roundEventId={round.eventId}
                          onDone={close}
                        />
                      )}
                    </FormDialog>
                  </span>
                )}
              </div>
              {round.complimentary && complimentary(round.complimentary)}
              <RoundItems round={round} />
            </li>
          ))}
        </ol>
      )}

      {otherComplimentary.length > 0 && (
        <div className="grid gap-2">
          <h4 className="text-sm font-medium">Other complimentary work</h4>
          {otherComplimentary.map((entry) => (
            <div key={entry.id}>{complimentary(entry)}</div>
          ))}
        </div>
      )}
    </section>
  );
}
