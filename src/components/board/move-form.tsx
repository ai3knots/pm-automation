"use client";

// The form a drop (or a card's button) opens: the same ones the deliverable page uses.
import { useQuery } from "@tanstack/react-query";

import { FormError } from "@/components/form-fields";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientDecisionForm, WithdrawForm } from "@/components/versions/client-decision-forms";
import { ReviewForm, SendForm } from "@/components/versions/review-forms";
import { NewVersionForm } from "@/components/versions/version-forms";
import { api } from "@/lib/api";
import type { BoardForm } from "@/lib/board";
import type { StaffDeliverableDto, VersionDto } from "@/lib/domain";

export type CardForm = BoardForm | "review";

export const FORM_TITLES: Record<CardForm, (title: string) => string> = {
  review: (title) => `Review ${title}`,
  return: (title) => `Return ${title}`,
  send: (title) => `Send ${title}`,
  client_approve: (title) => `Client approved ${title}`,
  client_changes: (title) => `Client asked for changes to ${title}`,
  new_version: (title) => `Start a new version after ${title}`,
  withdraw_decision: (title) => `Withdraw the client decision on ${title}`,
};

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

export function MoveForm({ form, deliverable, onDone }: Props & { form: CardForm }) {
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
