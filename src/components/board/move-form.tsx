"use client";

// The form a move on a client-facing card opens, wherever it was asked for: the
// same ones the card's client panel uses.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SubmitButton, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientDecisionForm, WithdrawForm } from "@/components/versions/client-decision-forms";
import { ReviewForm, SendForm } from "@/components/versions/review-forms";
import { NewVersionForm } from "@/components/versions/version-forms";
import { api } from "@/lib/api";
import type { ClientForm } from "@/lib/client-task";
import type { StaffDeliverableDto, VersionDto } from "@/lib/domain";

export type CardForm = ClientForm | "review";

export const FORM_TITLES: Record<CardForm, (title: string) => string> = {
  review: (title) => `Review ${title}`,
  return: (title) => `Return ${title}`,
  send: (title) => `Send ${title}`,
  client_approve: (title) => `Client approved ${title}`,
  client_changes: (title) => `Client asked for changes to ${title}`,
  new_version: (title) => `Start a new version after ${title}`,
  withdraw_decision: (title) => `Withdraw the client decision on ${title}`,
  ask_client: (title) => `Wait on the client for ${title}`,
};

/** Waiting on the client for something, such as a file. Not a way to send work. */
export function AskClientForm({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [need, setNeed] = useState("");
  const [by, setBy] = useState("");
  const save = useMutation({
    mutationFn: () =>
      api(`/tasks/${taskId}`, {
        method: "PATCH",
        body: { stage: "waiting", clientNextStep: need, ...(by ? { dueDate: by } : {}) },
      }),
    meta: { success: "Waiting on the client" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onDone();
    },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup>
        <SensitiveWarning />
        <p className="text-sm text-muted-foreground">
          For something we need from them, such as photos or a file. Work is sent to the client from
          internal review.
        </p>
        <TextField
          label="What we need from the client (may be told to them)"
          required
          maxLength={200}
          value={need}
          onChange={setNeed}
        />
        <TextField label="New end date (blank keeps it)" type="date" value={by} onChange={setBy} />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Wait on the client</SubmitButton>
      </FieldGroup>
    </form>
  );
}

type Props = { deliverable: StaffDeliverableDto; onDone: () => void };

/** The review needs the version's note and file link, which cards do not carry. */
function Review({ deliverable, start, onDone }: Props & { start: "approve" | "return" }) {
  const versions = useQuery({
    queryKey: ["projects", deliverable.projectId, "versions", deliverable.id],
    queryFn: () => api<VersionDto[]>(`/deliverables/${deliverable.id}/versions`),
  });
  if (versions.error) return <FormError error={versions.error} />;
  if (!versions.data) return <Skeleton className="h-64" />;
  return (
    <ReviewForm
      deliverable={deliverable}
      version={versions.data.find((v) => v.current)}
      start={start}
      only={start === "return"}
      onDone={onDone}
    />
  );
}

function Form({ form, deliverable, onDone }: Props & { form: Exclude<CardForm, "ask_client"> }) {
  switch (form) {
    case "review":
      return <Review deliverable={deliverable} start="approve" onDone={onDone} />;
    case "return":
      return <Review deliverable={deliverable} start="return" onDone={onDone} />;
    case "send":
      return <SendForm deliverable={deliverable} onDone={onDone} />;
    case "client_approve":
    case "client_changes":
      return <ClientDecisionForm deliverable={deliverable} decision={form} onDone={onDone} />;
    case "new_version":
      return (
        <NewVersionForm
          deliverableId={deliverable.id}
          number={deliverable.version + 1}
          keep={deliverable.review === "returned" ? deliverable : undefined}
          onSaved={onDone}
        />
      );
    case "withdraw_decision":
      return <WithdrawForm deliverable={deliverable} onDone={onDone} />;
  }
}

/** The forms need more than a card carries, so it is fetched when one opens. */
export function MoveForm({
  form,
  taskId,
  projectId,
  onDone,
}: {
  form: CardForm;
  taskId: string;
  projectId: string;
  onDone: () => void;
}) {
  const deliverable = useQuery({
    queryKey: ["projects", projectId, "deliverable", taskId],
    queryFn: () => api<StaffDeliverableDto>(`/deliverables/${taskId}`),
    enabled: form !== "ask_client",
  });
  if (form === "ask_client") return <AskClientForm taskId={taskId} onDone={onDone} />;
  if (deliverable.error) return <FormError error={deliverable.error} />;
  if (!deliverable.data) return <Skeleton className="h-64" />;
  return <Form form={form} deliverable={deliverable.data} onDone={onDone} />;
}
