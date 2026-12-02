"use client";

import { useId, useState } from "react";

import { FormDialog } from "@/components/form-dialog";
import { FormError, TextAreaField, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  COVER_CHECKS,
  type CoverChecks,
  REVIEW_STATE_LABELS,
  type StaffDeliverableDto,
} from "@/lib/domain";

import { ClientDecisionForm, WithdrawForm } from "./client-decision-forms";
import { useReview } from "./use-review";

type FormProps = { deliverable: StaffDeliverableDto; onDone: () => void };

function ApproveForm({ deliverable, onDone }: FormProps) {
  const id = useId();
  const isCover = deliverable.type === "cover";
  // Nothing is ticked in advance: each check is a deliberate answer.
  const [checks, setChecks] = useState(
    () => Object.fromEntries(COVER_CHECKS.map((c) => [c.key, false])) as CoverChecks,
  );
  const [overrideReason, setOverrideReason] = useState("");
  const [comment, setComment] = useState("");
  const save = useReview(deliverable, onDone);
  const unticked = COVER_CHECKS.filter((c) => !checks[c.key]).length;

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({
          action: "approve",
          comment,
          ...(isCover ? { checks, overrideReason } : {}),
        });
      }}
    >
      {isCover && (
        <>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Cover checks</legend>
            {COVER_CHECKS.map((check) => (
              <div key={check.key} className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-${check.key}`}
                  checked={checks[check.key]}
                  onCheckedChange={(value) => {
                    save.reset();
                    setChecks((current) => ({ ...current, [check.key]: value === true }));
                  }}
                />
                <Label htmlFor={`${id}-${check.key}`} className="font-normal">
                  {check.label}
                </Label>
              </div>
            ))}
          </fieldset>
          {unticked > 0 && (
            <TextAreaField
              label={`Reason for approving with ${unticked} not passed (otherwise return it)`}
              maxLength={1000}
              value={overrideReason}
              onChange={setOverrideReason}
            />
          )}
        </>
      )}
      <TextAreaField
        label="Review comment (optional, staff only)"
        maxLength={2000}
        value={comment}
        onChange={setComment}
      />
      <p className="text-xs text-muted-foreground">Decisions are kept for good.</p>
      <SensitiveWarning />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Approve"}
      </Button>
    </form>
  );
}

function ReturnForm({ deliverable, onDone }: FormProps) {
  const [comment, setComment] = useState("");
  const save = useReview(deliverable, onDone);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ action: "return", comment });
      }}
    >
      <TextAreaField
        label="What needs fixing (staff only)"
        required
        maxLength={2000}
        value={comment}
        onChange={setComment}
      />
      <p className="text-xs text-muted-foreground">
        The fix goes into a new version. Decisions are kept for good.
      </p>
      <SensitiveWarning />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Return to the team"}
      </Button>
    </form>
  );
}

function SendForm({ deliverable, onDone }: FormProps) {
  const [dueDate, setDueDate] = useState("");
  const [clientNextStep, setClientNextStep] = useState("");
  const save = useReview(deliverable, onDone);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ action: "send", dueDate: dueDate || null, clientNextStep });
      }}
    >
      <p className="text-sm text-muted-foreground">
        Record this once you have sent it. The CRM does not send anything itself.
      </p>
      <TextField
        label="Client's response due (blank if not agreed)"
        type="date"
        value={dueDate}
        onChange={setDueDate}
      />
      <TextField
        label="Client next step (may be told to the client)"
        value={clientNextStep}
        onChange={setClientNextStep}
      />
      <SensitiveWarning />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Mark as sent"}
      </Button>
    </form>
  );
}

/** What can happen next to the current version, in review or with the client. */
export function ReviewPanel({
  deliverable,
  canReview,
}: {
  deliverable: StaffDeliverableDto;
  canReview: boolean;
}) {
  const submit = useReview(deliverable);
  const { review, status, version } = deliverable;
  const open = status !== "with_client" && status !== "approved";
  // A submission that was withdrawn by hand, with no decision, can simply be sent in again.
  const canSubmit = open && (review === null || review === "lapsed");

  const message = review
    ? REVIEW_STATE_LABELS[review]
    : status === "with_client"
      ? "With the client. No internal review is recorded for this version."
      : open
        ? "Not yet submitted for internal review."
        : "No review or client decision is recorded for this version.";
  const decided = review === "client_approved" || review === "client_changes";

  return (
    <section aria-label="Review and approval" className="grid gap-3 rounded-lg border p-4">
      <h3 className="font-semibold">Review and approval of version {version}</h3>
      <p className="text-sm">{message}</p>
      <div className="flex flex-wrap items-center gap-2">
        {canSubmit && (
          <Button disabled={submit.isPending} onClick={() => submit.mutate({ action: "submit" })}>
            Submit for review
          </Button>
        )}
        {review === "awaiting_review" &&
          (canReview ? (
            <>
              <FormDialog title={`Approve version ${version}`} trigger="Approve">
                {(close) => <ApproveForm deliverable={deliverable} onDone={close} />}
              </FormDialog>
              <FormDialog title={`Return version ${version}`} trigger="Return" variant="outline">
                {(close) => <ReturnForm deliverable={deliverable} onDone={close} />}
              </FormDialog>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              The project&apos;s PM or an admin approves or returns it.
            </p>
          ))}
        {status === "with_client" && (
          <>
            <FormDialog title={`Client approved version ${version}`} trigger="Client approved">
              {(close) => (
                <ClientDecisionForm
                  deliverable={deliverable}
                  decision="client_approve"
                  onDone={close}
                />
              )}
            </FormDialog>
            <FormDialog
              title={`Client asked for changes to version ${version}`}
              trigger="Client asked for changes"
              variant="outline"
            >
              {(close) => (
                <ClientDecisionForm
                  deliverable={deliverable}
                  decision="client_changes"
                  onDone={close}
                />
              )}
            </FormDialog>
          </>
        )}
        {decided && canReview && (
          <FormDialog
            title={`Withdraw the client decision on version ${version}`}
            trigger="Withdraw this decision"
            variant="outline"
          >
            {(close) => <WithdrawForm deliverable={deliverable} onDone={close} />}
          </FormDialog>
        )}
        {review === "ready_to_send" && (
          <>
            <FormDialog title={`Send version ${version}`} trigger="Mark sent to client">
              {(close) => <SendForm deliverable={deliverable} onDone={close} />}
            </FormDialog>
            {canReview && (
              <FormDialog
                title={`Withdraw approval of version ${version}`}
                trigger="Withdraw approval"
                variant="outline"
              >
                {(close) => <ReturnForm deliverable={deliverable} onDone={close} />}
              </FormDialog>
            )}
          </>
        )}
      </div>
      <FormError error={submit.error} />
    </section>
  );
}
