"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { DueDate } from "@/components/due-date";
import { FormPanel } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { DELIVERABLE_LOOK, ProblemBadge, ReviewStateBadge, type Tone } from "@/components/status";
import { Button } from "@/components/ui/button";
import { WaitingOn } from "@/components/waiting-on";
import { api } from "@/lib/api";
import { type BoardDeliverableDto, deliverableMove, type Move } from "@/lib/board";
import {
  DELIVERABLE_STATUS_LABELS,
  DELIVERABLE_STATUSES,
  type DeliverableStatus,
  deliverableTitle,
  describeRounds,
} from "@/lib/domain";

import { BoardSkeleton } from "./board-skeleton";
import { type Column, Kanban } from "./kanban";
import { type CardForm, FORM_TITLES, MoveForm } from "./move-form";

const MARKER: Record<Tone, string> = {
  idle: "bg-idle",
  ours: "bg-ours",
  theirs: "bg-theirs",
  done: "bg-done",
  alert: "bg-destructive",
};

const COLUMNS: Column<DeliverableStatus>[] = DELIVERABLE_STATUSES.map((status) => ({
  id: status,
  label: DELIVERABLE_STATUS_LABELS[status],
  marker: MARKER[DELIVERABLE_LOOK[status][0]],
}));

type Direct = { card: BoardDeliverableDto; to: DeliverableStatus; move: Extract<Move, { kind: "save" | "submit" }> };

function Card({
  card,
  showBook,
  onOpen,
}: {
  card: BoardDeliverableDto;
  showBook: boolean;
  onOpen: (form: CardForm) => void;
}) {
  const { deliverable: d, bookTitle, canReview } = card;
  const title = deliverableTitle(d);
  const action: [CardForm, string] | null =
    d.review === "awaiting_review" && canReview
      ? ["review", "Review"]
      : d.review === "ready_to_send"
        ? ["send", "Mark sent"]
        : null;
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <Link
          href={`/projects/${d.projectId}/deliverables/${d.id}`}
          className="font-heading font-semibold wrap-anywhere hover:underline"
        >
          {title}
        </Link>
        {showBook && <span className="text-xs wrap-anywhere text-muted-foreground">{bookTitle}</span>}
      </div>
      {d.waitingOn !== "nobody" && <WaitingOn item={d} />}
      {d.dueDate && <DueDate date={d.dueDate} overdue={d.overdue} />}
      {d.review && d.review !== "sent" && d.review !== "client_approved" && (
        <ReviewStateBadge state={d.review} />
      )}
      {d.rounds.over > 0 && <ProblemBadge>Rounds: {describeRounds(d.rounds)}</ProblemBadge>}
      {action && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          aria-label={`${action[1]}: ${title}`}
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onClick={() => onOpen(action[0])}
        >
          {action[1]}
        </Button>
      )}
    </>
  );
}

export function DeliverableBoard({
  mine,
  projectId,
  initialCards,
}: {
  mine: boolean;
  /** One project's board. Left out: every live project's. */
  projectId?: string;
  initialCards?: BoardDeliverableDto[];
}) {
  const queryClient = useQueryClient();
  const key = ["projects", "board-deliverables", projectId ?? "all", mine];
  const { data, error } = useQuery({
    queryKey: key,
    queryFn: () =>
      api<BoardDeliverableDto[]>(
        `/board/deliverables?mine=${mine}${projectId ? `&project=${projectId}` : ""}`,
      ),
    initialData: initialCards,
  });
  const [open, setOpen] = useState<{ id: string; form: CardForm } | null>(null);

  const direct = useMutation({
    mutationFn: ({ card, move }: Direct) => {
      const { id, version } = card.deliverable;
      return move.kind === "save"
        ? api(`/deliverables/${id}`, { method: "PATCH", body: { status: move.status } })
        : api(`/deliverables/${id}/review`, { method: "POST", body: { action: "submit", version } });
    },
    onMutate: async ({ card, to }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<BoardDeliverableDto[]>(key);
      queryClient.setQueryData(
        key,
        before?.map((c) =>
          c.deliverable.id === card.deliverable.id
            ? { ...c, deliverable: { ...c.deliverable, status: to } }
            : c,
        ),
      );
      return { before };
    },
    onSuccess: (_data, { card, to }) => {
      toast.success(`${deliverableTitle(card.deliverable)} moved to ${DELIVERABLE_STATUS_LABELS[to]}`);
    },
    onError: (failure, { card }, context) => {
      queryClient.setQueryData(key, context?.before);
      toast.error(`${deliverableTitle(card.deliverable)} was not moved: ${failure.message}`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  if (!data) return error ? <FormError error={error} /> : <BoardSkeleton />;
  const chosen = open && data.find((c) => c.deliverable.id === open.id);

  function onMove(card: BoardDeliverableDto, to: DeliverableStatus) {
    const move = deliverableMove(card, to);
    if (move.kind === "form") setOpen({ id: card.deliverable.id, form: move.form });
    else if (move.kind !== "refused") direct.mutate({ card, to, move });
  }

  return (
    <div className="flex flex-col gap-3">
      <FormError error={error} />
      <Kanban
        label="Deliverables by status"
        columns={COLUMNS}
        cards={data}
        idOf={(card) => card.deliverable.id}
        // Two books can each have a "Cover v1".
        titleOf={(card) =>
          projectId
            ? deliverableTitle(card.deliverable)
            : `${deliverableTitle(card.deliverable)}, ${card.bookTitle}`
        }
        columnOf={(card) => card.deliverable.status}
        refusal={(card, to) => {
          const move = deliverableMove(card, to);
          return move.kind === "refused" ? move.reason : null;
        }}
        onMove={onMove}
      >
        {(card) => (
          <Card
            card={card}
            showBook={!projectId}
            onOpen={(form) => setOpen({ id: card.deliverable.id, form })}
          />
        )}
      </Kanban>
      {/* Outside the cards, so that nothing typed in a form can start a drag. */}
      {open && chosen && (
        <FormPanel
          title={FORM_TITLES[open.form](deliverableTitle(chosen.deliverable))}
          description={chosen.bookTitle}
          side
          open
          onOpenChange={(next) => !next && setOpen(null)}
        >
          {(close) => <MoveForm form={open.form} deliverable={chosen.deliverable} onDone={close} />}
        </FormPanel>
      )}
    </div>
  );
}
