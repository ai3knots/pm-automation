"use client";

import { useState } from "react";

import { FormError, SubmitButton, TextAreaField, TextField, ToggleField } from "@/components/form-fields";
import { RoundMeter } from "@/components/revisions/round-meter";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import {
  DECISION_CHANNELS,
  DECISION_CHANNEL_LABELS,
  type RoundSummary,
  type StaffDeliverableDto,
} from "@/lib/domain";
import { cn } from "@/lib/utils";

import { useReview } from "./use-review";

type FormProps = { deliverable: StaffDeliverableDto; onDone: () => void };

/** Says where this request would land against the allowance, before it is recorded. */
function NextRoundNotice({ rounds }: { rounds: RoundSummary }) {
  const next = rounds.used + 1;
  const limited = rounds.policy === "limited" && rounds.allowed !== null;
  const beyond = limited && next > rounds.allowed!;
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg border p-3 text-sm",
        beyond && "border-destructive/30 bg-alert-surface text-destructive",
      )}
    >
      <p role="note" aria-label="Revision round">
        This will be revision round {next}
        {!limited
          ? rounds.policy === "unlimited"
            ? ". Revisions are unlimited."
            : ". The allowance is not confirmed."
          : rounds.allowed === 0
            ? ". None are included, so it is beyond the allowance."
            : ` of ${rounds.allowed} included${beyond ? ", so it is beyond the allowance." : "."}`}
        {beyond && " It can still be recorded."}
      </p>
      <RoundMeter rounds={rounds} next />
    </div>
  );
}

/** Each line becomes one change to tick off, so show the lines as they will be. */
function ChangePreview({ text }: { text: string }) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  return (
    <div aria-live="polite" className="flex flex-col gap-1.5 text-sm">
      <p className="text-muted-foreground">
        {lines.length === 0
          ? "One response asking for changes is one revision round, however many changes it lists."
          : `One revision round with ${lines.length} change${lines.length === 1 ? "" : "s"} to tick off:`}
      </p>
      {lines.length > 0 && (
        <ul className="list-disc rounded-lg border bg-background py-2 pr-3 pl-8 wrap-anywhere">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Staff record what the client said, since there is no client portal. */
export function ClientDecisionForm({
  deliverable,
  decision,
  onDone,
}: FormProps & { decision: "client_approve" | "client_changes" }) {
  const changes = decision === "client_changes";
  const [values, setValues] = useState({
    channel: "",
    saidAt: "",
    comment: "",
    dueDate: "",
    clientNextStep: "",
  });
  const save = useReview(deliverable, onDone);
  const field = (name: keyof typeof values) => ({
    value: values[name],
    onChange: (value: string) => {
      save.reset();
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const { channel, saidAt, comment, dueDate, clientNextStep } = values;
        save.mutate({
          action: decision,
          channel: channel || undefined,
          // Typed in the browser's own time. Left out means now.
          saidAt: saidAt ? new Date(saidAt).toISOString() : undefined,
          comment,
          ...(changes ? { dueDate: dueDate || null, clientNextStep } : {}),
        });
      }}
    >
      <FieldGroup>
        <SensitiveWarning />
        {changes && <NextRoundNotice rounds={deliverable.rounds} />}
        <ToggleField
          label="How they told you"
          options={DECISION_CHANNELS.map((value) => ({
            value,
            label: DECISION_CHANNEL_LABELS[value],
          }))}
          {...field("channel")}
        />
        <TextField
          label="When (blank means now)"
          type="datetime-local"
          hint="In your computer’s time zone."
          {...field("saidAt")}
        />
        <TextAreaField
          label={
            changes
              ? "What they asked for, one change per line (staff only)"
              : "What they said (optional, staff only)"
          }
          required={changes}
          maxLength={2000}
          {...field("comment")}
        />
        {changes && (
          <>
            <ChangePreview text={values.comment} />
            <TextField
              label="Our due date for the next version (blank if not confirmed)"
              type="date"
              {...field("dueDate")}
            />
            <TextField
              label="Client next step (may be told to the client)"
              {...field("clientNextStep")}
            />
          </>
        )}
        <p className="text-sm text-muted-foreground">Decisions are kept for good.</p>
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>
          {changes ? "Record change request" : "Record approval"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

export function WithdrawForm({ deliverable, onDone }: FormProps) {
  const [comment, setComment] = useState("");
  const save = useReview(deliverable, onDone);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ action: "client_withdraw", comment });
      }}
    >
      <FieldGroup>
        <SensitiveWarning />
        <p className="text-sm text-muted-foreground">
          For a decision recorded in error. It goes back to being with the client, with the earlier
          due date and next steps. The mistake stays in the history but no longer counts.
        </p>
        <TextAreaField
          label="Why it is being withdrawn"
          required
          maxLength={2000}
          value={comment}
          onChange={setComment}
        />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Withdraw decision</SubmitButton>
      </FieldGroup>
    </form>
  );
}
