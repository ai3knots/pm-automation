"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CheckSquare } from "lucide-react";
import Link from "next/link";
import { memo, useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { type Column, Kanban } from "@/components/board/kanban";
import { DueDate } from "@/components/due-date";
import { CheckField } from "@/components/form-fields";
import { PriorityBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { clientMoveRefusal } from "@/lib/client-task";
import type { TaskDto } from "@/lib/domain";
import { generateKeyBetween } from "@/lib/fractional-index";
import type { StaffRole } from "@/lib/roles";
import {
  moveRefusal,
  TASK_STAGE_LABELS,
  TASK_STAGES,
  type TaskPriority,
  type TaskStage,
} from "@/lib/task-board";
import type { TaskWithMetaDto } from "@/server/tasks";

import { ClientBadges } from "./client-badges";
import { PeopleStack } from "./people";

const COLUMNS: Column<TaskStage>[] = TASK_STAGES.map((stage) => ({
  id: stage,
  label: TASK_STAGE_LABELS[stage],
  marker: stage === "completed" || stage === "published" ? "bg-done" : "bg-foreground/45",
}));

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export type TaskSortMode = "manual" | "urgency";
type BoardTask = TaskDto | TaskWithMetaDto;

function hasMeta(card: BoardTask): card is TaskWithMetaDto {
  return "checklist" in card || "position" in card;
}

function compareManual(a: BoardTask, b: BoardTask): number {
  const posA = hasMeta(a) ? a.position : null;
  const posB = hasMeta(b) ? b.position : null;
  if (posA && posB && posA !== posB) return posA < posB ? -1 : 1;
  if (posA && !posB) return -1;
  if (!posA && posB) return 1;
  return a.createdAt.localeCompare(b.createdAt);
}

function compareByUrgency(a: BoardTask, b: BoardTask): number {
  if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
  if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
    return a.dueDate.localeCompare(b.dueDate);
  }
  if (a.dueDate && !b.dueDate) return -1;
  if (!a.dueDate && b.dueDate) return 1;
  const pDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
  if (pDiff !== 0) return pDiff;
  return compareManual(a, b);
}

type Viewer = { id: string; role: StaffRole };
type Change = { id: string; title: string; from: TaskStage; to: TaskStage; undo?: boolean };
/** What holds the cards, whichever board it is. */
type Held = { tasks: BoardTask[] };

const Card = memo(function Card({
  card,
  showBook,
  selected,
  onToggleSelect,
  sortMode,
  canMoveUp,
  canMoveDown,
  onReorder,
}: {
  card: BoardTask;
  showBook?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string, next: boolean) => void;
  sortMode: TaskSortMode;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onReorder: (dir: -1 | 1) => void;
}) {
  const checklist = hasMeta(card) ? card.checklist : undefined;
  return (
    <>
      <div className="flex items-start gap-2">
        {onToggleSelect && (
          <div
            className="pt-0.5"
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          >
            <Checkbox
              checked={selected}
              aria-label={`Select ${card.title}`}
              onCheckedChange={(checked) => onToggleSelect(card.id, checked === true)}
            />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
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
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <ClientBadges card={card} />
        {card.priority !== "medium" && <PriorityBadge priority={card.priority} />}
        {card.fromCall && <Badge variant="secondary">Voice agent</Badge>}
        {checklist && checklist.total > 0 && (
          <Badge variant="outline" className="gap-1 tabular-nums">
            <CheckSquare className="size-3" aria-hidden="true" />
            {checklist.done}/{checklist.total}
          </Badge>
        )}
      </div>
      {card.dueDate && <DueDate date={card.dueDate} overdue={card.overdue} />}
      <div className="flex items-center justify-between gap-2 border-t pt-2">
        <PeopleStack
          owner={{ id: card.ownerId, name: card.ownerName }}
          members={card.members}
        />
        <div className="flex items-center gap-1">
          {sortMode === "manual" && (canMoveUp || canMoveDown) && (
            <div
              className="flex items-center opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-6"
                disabled={!canMoveUp}
                aria-label={`Move ${card.title} up`}
                onClick={() => onReorder(-1)}
              >
                <ArrowUp className="size-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-6"
                disabled={!canMoveDown}
                aria-label={`Move ${card.title} down`}
                onClick={() => onReorder(1)}
              >
                <ArrowDown className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          )}
          <span className="text-xs text-muted-foreground tabular-nums">
            {card.estimatedHours} h
          </span>
        </div>
      </div>
    </>
  );
});

/**
 * Cards by stage. A move shows at once, and goes back if refused.
 */
export function TaskKanban({
  viewer,
  queryKey,
  cards,
  showBook,
  selectedIds,
  onToggleSelect,
}: {
  viewer: Viewer;
  queryKey: readonly unknown[];
  cards: BoardTask[];
  /** On a board across projects, where two books can each have a "Cover". */
  showBook?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string, selected: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [sortMode, setSortMode] = useState<TaskSortMode>("manual");
  const [showCancelled, setShowCancelled] = useState(false);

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
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["board", "workload"] });
    },
  });

  const reorder = useMutation({
    mutationFn: ({ id, position }: { id: string; position: string }) =>
      api(`/tasks/${id}`, { method: "PATCH", body: { position } }),
    onMutate: async ({ id, position }) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<Held>(queryKey);
      queryClient.setQueryData<Held>(
        queryKey,
        before && {
          ...before,
          tasks: before.tasks.map((task) =>
            task.id === id ? { ...task, position } : task,
          ),
        },
      );
      return { before };
    },
    onError: (failure, _vars, context) => {
      queryClient.setQueryData(queryKey, context?.before);
      toast.error(`Could not reorder card: ${failure.message}`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  const named = useCallback(
    (card: BoardTask) => (showBook ? `${card.title}, ${card.bookTitle}` : card.title),
    [showBook],
  );
  const cancelled = cards.filter((card) => card.stage === "cancelled").length;

  const sorted = useMemo(() => {
    const base = showCancelled ? cards : cards.filter((card) => card.stage !== "cancelled");
    return [...base].sort(sortMode === "manual" ? compareManual : compareByUrgency);
  }, [cards, showCancelled, sortMode]);

  const stageLists = useMemo(() => {
    const map = new Map<TaskStage, BoardTask[]>();
    for (const c of sorted) {
      const list = map.get(c.stage) ?? [];
      list.push(c);
      map.set(c.stage, list);
    }
    return map;
  }, [sorted]);

  const columns = useMemo(
    () => (showCancelled ? COLUMNS : COLUMNS.filter((column) => column.id !== "cancelled")),
    [showCancelled],
  );

  function handleReorder(card: BoardTask, dir: -1 | 1) {
    const list = stageLists.get(card.stage) ?? [];
    const idx = list.findIndex((c) => c.id === card.id);
    if (idx === -1) return;
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= list.length) return;

    // Compute fractional position relative to neighbors at the new slot
    const prev = dir === -1 ? list[targetIdx - 1] : list[targetIdx];
    const next = dir === -1 ? list[targetIdx] : list[targetIdx + 1];
    const prevPos = prev && hasMeta(prev) ? prev.position : null;
    const nextPos = next && hasMeta(next) ? next.position : null;

    try {
      const position = generateKeyBetween(prevPos, nextPos);
      reorder.mutate({ id: card.id, position });
    } catch {
      // Fallback if existing keys are identical or uninitialized
      const fallback = generateKeyBetween(null, null);
      reorder.mutate({ id: card.id, position: fallback });
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {cancelled > 0 && (
            <div className="w-fit">
              <CheckField
                label={`Show cancelled (${cancelled})`}
                checked={showCancelled}
                onChange={setShowCancelled}
              />
            </div>
          )}
        </div>

        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          aria-label="Card order"
          value={sortMode}
          onValueChange={(value) => {
            if (value) setSortMode(value as TaskSortMode);
          }}
        >
          <ToggleGroupItem value="manual">Manual</ToggleGroupItem>
          <ToggleGroupItem value="urgency">Urgency</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <Kanban
        label="Cards by stage"
        columns={columns}
        cards={sorted}
        idOf={(card) => card.id}
        titleOf={named}
        columnOf={(card) => card.stage}
        refusal={(card, to) =>
          card.client ? clientMoveRefusal(viewer, card, to) : moveRefusal(viewer, card, to)
        }
        onMove={(card, to) => {
          // Warn only: the form is the client's to return, and the team may carry on without it.
          const starting =
            to === "in_progress" || to === "review" || to === "revisions" || to === "ready" || to === "completed";
          if (
            card.formWait &&
            starting &&
            !window.confirm(`${card.formWait}. It has not come back yet. Move anyway?`)
          ) {
            return;
          }
          move.mutate({ id: card.id, title: card.title, from: card.stage, to });
        }}
      >
        {(card) => {
          const list = stageLists.get(card.stage) ?? [];
          const idx = list.findIndex((c) => c.id === card.id);
          return (
            <Card
              card={card}
              showBook={showBook}
              selected={selectedIds?.has(card.id) ?? false}
              onToggleSelect={onToggleSelect}
              sortMode={sortMode}
              canMoveUp={idx > 0}
              canMoveDown={idx >= 0 && idx < list.length - 1}
              onReorder={(dir) => handleReorder(card, dir)}
            />
          );
        }}
      </Kanban>
    </div>
  );
}
