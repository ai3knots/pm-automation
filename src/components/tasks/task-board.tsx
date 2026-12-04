"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { toast } from "sonner";

import { type Column, Kanban } from "@/components/board/kanban";
import { DueDate } from "@/components/due-date";
import { PriorityBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import type { TaskBoardDto, TaskDto } from "@/lib/domain";
import type { StaffRole } from "@/lib/roles";
import { moveRefusal, TASK_STAGE_LABELS, TASK_STAGES, type TaskStage } from "@/lib/task-board";

import { PeopleStack } from "./people";

const COLUMNS: Column<TaskStage>[] = TASK_STAGES.map((stage) => ({
  id: stage,
  label: TASK_STAGE_LABELS[stage],
  marker: stage === "completed" ? "bg-done" : "bg-foreground/45",
}));

type Change = { id: string; title: string; from: TaskStage; to: TaskStage; undo?: boolean };

function Card({ card }: { card: TaskDto }) {
  return (
    <>
      <Link
        href={`/projects/${card.projectId}/tasks/${card.id}`}
        className="font-heading font-semibold wrap-anywhere hover:underline"
      >
        {card.title}
      </Link>
      <div className="flex flex-wrap items-center gap-1.5">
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

/** One project's cards by stage. A move shows at once, and goes back if refused. */
export function TaskKanban({
  viewer,
  queryKey,
  cards,
}: {
  viewer: { id: string; role: StaffRole };
  queryKey: readonly unknown[];
  cards: TaskDto[];
}) {
  const queryClient = useQueryClient();
  const move = useMutation({
    mutationFn: ({ id, to }: Change) => api(`/tasks/${id}`, { method: "PATCH", body: { stage: to } }),
    onMutate: async ({ id, to }) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<TaskBoardDto>(queryKey);
      queryClient.setQueryData<TaskBoardDto>(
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

  return (
    <Kanban
      label="Cards by stage"
      columns={COLUMNS}
      cards={cards}
      idOf={(card) => card.id}
      titleOf={(card) => card.title}
      columnOf={(card) => card.stage}
      refusal={(card, to) => moveRefusal(viewer, card, to)}
      onMove={(card, to) => move.mutate({ id: card.id, title: card.title, from: card.stage, to })}
    >
      {(card) => <Card card={card} />}
    </Kanban>
  );
}
