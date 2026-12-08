"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { type Column, Kanban } from "@/components/board/kanban";
import { type CardForm, FORM_TITLES, MoveForm } from "@/components/board/move-form";
import { DueDate } from "@/components/due-date";
import { FormPanel } from "@/components/form-dialog";
import { PriorityBadge, ProblemBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { clientMove, clientViewer } from "@/lib/client-task";
import type { TaskDto } from "@/lib/domain";
import type { StaffRole } from "@/lib/roles";
import { moveRefusal, TASK_STAGE_LABELS, TASK_STAGES, type TaskStage } from "@/lib/task-board";

import { ClientBadges } from "./client-badges";
import { PeopleStack } from "./people";

const COLUMNS: Column<TaskStage>[] = TASK_STAGES.map((stage) => ({
  id: stage,
  label: TASK_STAGE_LABELS[stage],
  marker: stage === "completed" ? "bg-done" : "bg-foreground/45",
}));

type Viewer = { id: string; role: StaffRole };
type Change = { id: string; title: string; from: TaskStage; to: TaskStage; undo?: boolean };
/** What holds the cards, whichever board it is. */
type Held = { tasks: TaskDto[] };

/** What moving a client-facing card would do, or null for an internal one. */
function clientMoveFor(viewer: Viewer, card: TaskDto, to: TaskStage) {
  if (!card.client) return null;
  return clientMove(
    { stage: card.stage, ...card.client },
    clientViewer(viewer, { ...card, client: card.client }),
    to,
  );
}

function Card({
  card,
  viewer,
  showBook,
  onOpen,
}: {
  card: TaskDto;
  viewer: Viewer;
  showBook?: boolean;
  onOpen: (form: CardForm) => void;
}) {
  const who = card.client && clientViewer(viewer, { ...card, client: card.client });
  const action: [CardForm, string] | null =
    card.client?.review === "awaiting_review" && who?.reviews
      ? ["review", "Review"]
      : card.client?.review === "ready_to_send" && who?.manages
        ? ["send", "Mark sent"]
        : null;
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <Link
          href={`/projects/${card.projectId}/tasks/${card.id}`}
          className="font-heading font-semibold wrap-anywhere hover:underline"
        >
          {card.title}
        </Link>
        {showBook && (
          <span className="text-xs wrap-anywhere text-muted-foreground">{card.bookTitle}</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <ClientBadges card={card} />
        <PriorityBadge priority={card.priority} />
        {card.fromCall && <Badge variant="secondary">Voice agent</Badge>}
      </div>
      {card.dueDate && <DueDate date={card.dueDate} overdue={card.overdue} />}
      {card.client?.overAllowance && (
        <ProblemBadge>Rounds: {card.client.overAllowance}</ProblemBadge>
      )}
      {action && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          aria-label={`${action[1]}: ${card.title}`}
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onClick={() => onOpen(action[0])}
        >
          {action[1]}
        </Button>
      )}
      <div className="flex items-center justify-between gap-2 border-t pt-2">
        <PeopleStack
          owner={{ id: card.ownerId, name: card.ownerName }}
          members={card.members}
        />
        <span className="text-xs text-muted-foreground tabular-nums">{card.estimatedHours} h</span>
      </div>
    </>
  );
}

/**
 * Cards by stage. A plain move shows at once, and goes back if refused. A move
 * on client work that needs something recorded opens the form for it instead.
 */
export function TaskKanban({
  viewer,
  queryKey,
  cards,
  showBook,
}: {
  viewer: Viewer;
  queryKey: readonly unknown[];
  cards: TaskDto[];
  /** On a board across projects, where two books can each have a "Cover". */
  showBook?: boolean;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<{ card: TaskDto; form: CardForm } | null>(null);
  const move = useMutation({
    mutationFn: ({ id, to }: Change) => api(`/tasks/${id}`, { method: "PATCH", body: { stage: to } }),
    onMutate: async ({ id, to }) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<Held>(queryKey);
      queryClient.setQueryData<Held>(
        queryKey,
        before && {
          ...before,
          tasks: before.tasks.map((task) => (task.id === id ? { ...task, stage: to } : task)),
        },
      );
      return { before };
    },
    onSuccess: (_data, change) => {
      const said = `${change.title} moved to ${TASK_STAGE_LABELS[change.to]}`;
      // Going back on client work can need a form of its own, so only plain cards offer it.
      const client = cards.find((card) => card.id === change.id)?.client;
      if (change.undo || client) return toast.success(said);
      toast.success(said, {
        duration: 8000,
        action: {
          label: "Undo",
          onClick: () => move.mutate({ ...change, from: change.to, to: change.from, undo: true }),
        },
      });
    },
    onError: (failure, change, context) => {
      queryClient.setQueryData(queryKey, context?.before);
      toast.error(`${change.title} was not moved: ${failure.message}`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  const named = (card: TaskDto) => (showBook ? `${card.title}, ${card.bookTitle}` : card.title);

  return (
    <>
      <Kanban
        label="Cards by stage"
        columns={COLUMNS}
        cards={cards}
        idOf={(card) => card.id}
        titleOf={named}
        columnOf={(card) => card.stage}
        refusal={(card, to) => {
          const client = clientMoveFor(viewer, card, to);
          if (!client) return moveRefusal(viewer, card, to);
          return client.kind === "refused" ? client.reason : null;
        }}
        onMove={(card, to) => {
          const client = clientMoveFor(viewer, card, to);
          if (client?.kind === "form") setOpen({ card, form: client.form });
          else move.mutate({ id: card.id, title: card.title, from: card.stage, to });
        }}
      >
        {(card) => (
          <Card
            card={card}
            viewer={viewer}
            showBook={showBook}
            onOpen={(form) => setOpen({ card, form })}
          />
        )}
      </Kanban>
      {/* Outside the cards, so that nothing typed in a form can start a drag. */}
      {open && (
        <FormPanel
          title={FORM_TITLES[open.form](open.card.title)}
          description={open.card.bookTitle}
          side
          open
          onOpenChange={(next) => !next && setOpen(null)}
        >
          {(close) => (
            <MoveForm
              form={open.form}
              taskId={open.card.id}
              projectId={open.card.projectId}
              onDone={close}
            />
          )}
        </FormPanel>
      )}
    </>
  );
}
