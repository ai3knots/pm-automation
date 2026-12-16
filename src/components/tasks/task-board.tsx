"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { type Column, Kanban } from "@/components/board/kanban";
import { DueDate } from "@/components/due-date";
import { CheckField } from "@/components/form-fields";
import { PriorityBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { clientMoveRefusal } from "@/lib/client-task";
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

function Card({ card, showBook }: { card: TaskDto; showBook?: boolean }) {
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
 * Cards by stage. A move shows at once, and goes back if refused.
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
      if (change.undo) return toast.success(said);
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
  // Cancelled cards are kept, not deleted, but are out of the way unless asked for.
  const [showCancelled, setShowCancelled] = useState(false);
  const cancelled = cards.filter((card) => card.stage === "cancelled").length;
  const shown = showCancelled ? cards : cards.filter((card) => card.stage !== "cancelled");
  const columns = showCancelled ? COLUMNS : COLUMNS.filter((column) => column.id !== "cancelled");

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {cancelled > 0 && (
        <div className="w-fit">
          <CheckField
            label={`Show cancelled (${cancelled})`}
            checked={showCancelled}
            onChange={setShowCancelled}
          />
        </div>
      )}
      <Kanban
        label="Cards by stage"
        columns={columns}
        cards={shown}
        idOf={(card) => card.id}
        titleOf={named}
        columnOf={(card) => card.stage}
        refusal={(card, to) =>
          card.client ? clientMoveRefusal(viewer, card, to) : moveRefusal(viewer, card, to)
        }
        onMove={(card, to) => move.mutate({ id: card.id, title: card.title, from: card.stage, to })}
      >
        {(card) => <Card card={card} showBook={showBook} />}
      </Kanban>
    </div>
  );
}
