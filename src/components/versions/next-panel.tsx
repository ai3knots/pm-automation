"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";

import { AskClientForm } from "@/components/board/move-form";
import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ReviewStateBadge, type Tone } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import type { ProjectDto, StaffDeliverableDto, VersionDto } from "@/lib/domain";
import type { TaskStage } from "@/lib/task-board";
import { cn } from "@/lib/utils";

import { ClientDecisionForm, WithdrawForm } from "./client-decision-forms";
import { approvalLapsed, latestStanding } from "./progress";
import { ReviewForm, SendForm, WithdrawApprovalForm } from "./review-forms";
import { useReview } from "./use-review";
import { EditVersionForm, NewVersionForm } from "./version-forms";

const EDGE: Record<Tone, string> = {
  idle: "border-t-idle",
  ours: "border-t-ours",
  theirs: "border-t-theirs",
  done: "border-t-done",
  alert: "border-t-destructive",
};

function Panel({
  tone,
  title,
  badge,
  children,
}: {
  tone: Tone;
  title: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-label="Review and approval"
      aria-describedby={id}
      className={cn("flex flex-col gap-3 rounded-xl border border-t-4 bg-card p-4 sm:p-5", EDGE[tone])}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="font-heading text-xl font-semibold">
          {title}
        </h2>
        {badge}
      </div>
      {children}
    </section>
  );
}

const Actions = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-wrap items-center gap-2">{children}</div>
);

function Said({ label, children }: { label: string; children: string }) {
  return (
    <div className="rounded-lg border bg-background p-3 text-sm">
      <p className="font-semibold">{label}</p>
      <p className="wrap-anywhere whitespace-pre-wrap">{children}</p>
    </div>
  );
}

export function StartVersionButton({
  deliverable,
  primary,
}: {
  deliverable: StaffDeliverableDto;
  primary?: boolean;
}) {
  return (
    <FormDialog title="Start new version" variant={primary ? "default" : "outline"} side>
      {(close) => (
        <NewVersionForm
          deliverableId={deliverable.id}
          number={deliverable.version + 1}
          keep={deliverable.review === "returned" ? deliverable : undefined}
          onSaved={close}
        />
      )}
    </FormDialog>
  );
}

function Archived({ deliverable }: { deliverable: StaffDeliverableDto }) {
  const queryClient = useQueryClient();
  const restore = useMutation({
    mutationFn: () =>
      api(`/deliverables/${deliverable.id}/archive`, { method: "PATCH", body: { archived: false } }),
    meta: { success: "Restored" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  return (
    <Panel tone="idle" title="Restore this card to work on it">
      <p>It is cancelled, so it is out of use. Its history is kept.</p>
      <Actions>
        <Button disabled={restore.isPending} onClick={() => restore.mutate()}>
          {restore.isPending && <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />}
          Restore
        </Button>
      </Actions>
      <FormError error={restore.error} />
    </Panel>
  );
}

/** A plain move of this card, with nothing else to record. */
function useMoveTo(taskId: string, stage: TaskStage, success: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api(`/tasks/${taskId}`, { method: "PATCH", body: { stage } }),
    meta: { success },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
}

function OnHold({ taskId, back }: { taskId: string; back: TaskStage }) {
  const resume = useMoveTo(taskId, back, "Taken off hold");
  return (
    <Panel tone="idle" title="This work is on hold">
      <p>Nobody has the next move. Take it off hold to carry on.</p>
      <Actions>
        <Button disabled={resume.isPending} onClick={() => resume.mutate()}>
          {resume.isPending && <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />}
          Take off hold
        </Button>
      </Actions>
      <FormError error={resume.error} />
    </Panel>
  );
}

function AskClientButton({ taskId }: { taskId: string }) {
  return (
    <FormDialog title="Wait on the client" trigger="Ask the client for something" variant="ghost">
      {(close) => <AskClientForm taskId={taskId} onDone={close} />}
    </FormDialog>
  );
}

/** Waiting on them for something we asked for, rather than for their answer. */
function Asked({ deliverable }: { deliverable: StaffDeliverableDto }) {
  const carryOn = useMoveTo(deliverable.id, "in_progress", "Back in progress");
  return (
    <Panel tone="theirs" title="Waiting for something from the client">
      <p className="wrap-anywhere">{deliverable.clientNextStep ?? "What we need is not recorded."}</p>
      <Actions>
        <Button disabled={carryOn.isPending} onClick={() => carryOn.mutate()}>
          {carryOn.isPending && <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />}
          We have it, carry on
        </Button>
      </Actions>
      <FormError error={carryOn.error} />
    </Panel>
  );
}

type Props = {
  deliverable: StaffDeliverableDto;
  stage: TaskStage;
  resumeStage: TaskStage | null;
  project: Pick<ProjectDto, "pmName">;
  /** The current version, with its review history. */
  version?: VersionDto;
  canReview: boolean;
};

/** What happens next to the current version, and who can do it. */
export function NextPanel({ deliverable, project, version, canReview, stage, resumeStage }: Props) {
  const submit = useReview(deliverable);
  const { review, status, version: number } = deliverable;
  if (deliverable.archived) return <Archived deliverable={deliverable} />;
  if (status === "on_hold") {
    return <OnHold taskId={deliverable.id} back={resumeStage ?? "in_progress"} />;
  }
  if (stage === "waiting" && status !== "with_client") return <Asked deliverable={deliverable} />;

  const badge = review && <ReviewStateBadge state={review} />;
  const last = version && latestStanding(version.events);
  const reviewer = project.pmName ? ` The PM is ${project.pmName}.` : " No PM is assigned yet.";

  const submitButton = (
    <Button disabled={submit.isPending} onClick={() => submit.mutate({ action: "submit" })}>
      {submit.isPending && <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />}
      Submit for review
    </Button>
  );
  const withdrawDecision = canReview ? (
    <FormDialog
      title={`Withdraw the client decision on version ${number}`}
      trigger="Withdraw this decision"
      variant="outline"
    >
      {(close) => <WithdrawForm deliverable={deliverable} onDone={close} />}
    </FormDialog>
  ) : (
    <p className="text-sm text-muted-foreground">
      If it was recorded in error, the PM or an admin can withdraw it.
    </p>
  );

  switch (review) {
    case "awaiting_review":
      return (
        <Panel
          tone="ours"
          title={canReview ? `Review version ${number}` : `Version ${number} is waiting for review`}
          badge={badge}
        >
          {canReview ? (
            <>
              <p>Nothing reaches the client until it is approved here.</p>
              <Actions>
                {(["approve", "return"] as const).map((start) => (
                  <FormDialog
                    key={start}
                    title={`Review version ${number}`}
                    trigger={start === "approve" ? "Approve" : "Return"}
                    variant={start === "approve" ? "default" : "outline"}
                    side
                  >
                    {(close) => (
                      <ReviewForm
                        deliverable={deliverable}
                        version={version}
                        start={start}
                        onDone={close}
                      />
                    )}
                  </FormDialog>
                ))}
              </Actions>
            </>
          ) : (
            <p>The project’s PM or an admin approves or returns it.{reviewer}</p>
          )}
        </Panel>
      );

    case "ready_to_send":
      return (
        <Panel tone="ours" title={`Send version ${number} to the client`} badge={badge}>
          <p>Send it the usual way, then record it here so the client’s turn starts.</p>
          <Actions>
            <FormDialog title={`Send version ${number}`} trigger="Mark sent to client">
              {(close) => <SendForm deliverable={deliverable} onDone={close} />}
            </FormDialog>
            {canReview && (
              <FormDialog
                title={`Withdraw approval of version ${number}`}
                trigger="Withdraw approval"
                variant="ghost"
              >
                {(close) => <WithdrawApprovalForm deliverable={deliverable} onDone={close} />}
              </FormDialog>
            )}
          </Actions>
        </Panel>
      );

    case "returned":
      return (
        <Panel tone="ours" title={`Fix it in version ${number + 1}`} badge={badge}>
          {last?.comment && <Said label="What needs fixing">{last.comment}</Said>}
          <Actions>
            <StartVersionButton deliverable={deliverable} primary />
          </Actions>
        </Panel>
      );

    case "client_changes":
      return (
        <Panel tone="ours" title={`Make the changes in version ${number + 1}`} badge={badge}>
          {last?.comment && <Said label="What the client asked for">{last.comment}</Said>}
          <p className="text-sm text-muted-foreground">
            Tick each change off under Revision rounds as it is done.
          </p>
          <Actions>
            <StartVersionButton deliverable={deliverable} primary />
            <AskClientButton taskId={deliverable.id} />
            {withdrawDecision}
          </Actions>
        </Panel>
      );

    case "client_approved":
      return (
        <Panel tone="done" title={`Version ${number} is finished`} badge={badge}>
          <p>Nothing more is needed. Start a new version only if the work changes.</p>
          <Actions>{withdrawDecision}</Actions>
        </Panel>
      );
  }

  if (status === "with_client") {
    return (
      <Panel tone="theirs" title="Waiting for the client’s answer" badge={badge}>
        <p>
          {review === "sent"
            ? "When they reply, record what they said."
            : "With the client. No internal review is recorded for this version."}
        </p>
        <Actions>
          <FormDialog title={`Client approved version ${number}`} trigger="Client approved">
            {(close) => (
              <ClientDecisionForm deliverable={deliverable} decision="client_approve" onDone={close} />
            )}
          </FormDialog>
          <FormDialog
            title={`Client asked for changes to version ${number}`}
            trigger="Client asked for changes"
            variant="outline"
            side
          >
            {(close) => (
              <ClientDecisionForm deliverable={deliverable} decision="client_changes" onDone={close} />
            )}
          </FormDialog>
        </Actions>
      </Panel>
    );
  }

  if (status === "approved") {
    return (
      <Panel tone="done" title={`Version ${number} is approved`}>
        <p>No review or client decision is recorded for this version.</p>
      </Panel>
    );
  }

  if (approvalLapsed(deliverable, version)) {
    return (
      <Panel tone="ours" title={`Carry on in version ${number + 1}`} badge={badge}>
        <p>
          Version {number} was decided on, then moved out of review by hand. It cannot be submitted
          again, so the next round of work goes into a new version.
        </p>
        <Actions>
          <StartVersionButton deliverable={deliverable} primary />
        </Actions>
      </Panel>
    );
  }

  // Not yet submitted, or a submission that was withdrawn by hand with no decision.
  return (
    <Panel
      tone={status === "not_started" ? "idle" : "ours"}
      title={
        review === "lapsed"
          ? `Submit version ${number} again`
          : `Finish version ${number}, then submit it`
      }
      badge={badge}
    >
      <p>
        {review === "lapsed"
          ? "It was moved out of review by hand, so the earlier submission no longer applies."
          : "Not yet submitted for internal review."}
      </p>
      <Actions>
        {submitButton}
        <AskClientButton taskId={deliverable.id} />
        {version && !version.fixed && !version.fileUrl && (
          <FormDialog title={`Version ${number}`} trigger="Add a file link first" variant="ghost">
            {(close) => <EditVersionForm version={version} onSaved={close} />}
          </FormDialog>
        )}
      </Actions>
      <FormError error={submit.error} />
    </Panel>
  );
}
