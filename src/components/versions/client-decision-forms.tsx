"use client";

import { useState } from "react";

import { FormError, SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { DECISION_CHANNELS, DECISION_CHANNEL_LABELS, type StaffDeliverableDto } from "@/lib/domain";

import { useReview } from "./use-review";

type FormProps = { deliverable: StaffDeliverableDto; onDone: () => void };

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
      className="grid gap-4"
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
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="How they told you"
          placeholder="Choose"
          options={DECISION_CHANNELS.map((value) => ({
            value,
            label: DECISION_CHANNEL_LABELS[value],
          }))}
          {...field("channel")}
        />
        <TextField label="When (blank means now)" type="datetime-local" {...field("saidAt")} />
      </div>
      <TextAreaField
        label={changes ? "What they asked for (staff only)" : "What they said (optional, staff only)"}
        required={changes}
        maxLength={2000}
        {...field("comment")}
      />
      {changes && (
        <>
          <p className="text-sm text-muted-foreground">
            One response asking for changes is one revision round, however many changes it lists.
          </p>
          <TextField
            label="Our due date for the next version (blank if not confirmed)"
            type="date"
            {...field("dueDate")}
          />
          <TextField label="Client next step (may be told to the client)" {...field("clientNextStep")} />
        </>
      )}
      <p className="text-xs text-muted-foreground">Decisions are kept for good.</p>
      <SensitiveWarning />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : changes ? "Record change request" : "Record approval"}
      </Button>
    </form>
  );
}

export function WithdrawForm({ deliverable, onDone }: FormProps) {
  const [comment, setComment] = useState("");
  const save = useReview(deliverable, onDone);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ action: "client_withdraw", comment });
      }}
    >
      <p className="text-sm text-muted-foreground">
        For a decision recorded in error. It goes back to being with the client, with the earlier due
        date and next steps. The mistake stays in the history but no longer counts.
      </p>
      <TextAreaField
        label="Why it is being withdrawn"
        required
        maxLength={2000}
        value={comment}
        onChange={setComment}
      />
      <SensitiveWarning />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Withdraw decision"}
      </Button>
    </form>
  );
}
