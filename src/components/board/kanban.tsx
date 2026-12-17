"use client";

// Columns with cards that can be dragged between them, by mouse, touch or keyboard.
import {
  type Announcements,
  closestCenter,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  KeyboardSensor,
  type KeyboardCoordinateGetter,
  MouseSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { ArrowRightLeft, GripVertical } from "lucide-react";
import { memo, useId, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type Column<C extends string> = { id: C; label: string; marker: string };

type Props<T, C extends string> = {
  label: string;
  columns: Column<C>[];
  cards: T[];
  idOf: (card: T) => string;
  titleOf: (card: T) => string;
  columnOf: (card: T) => C;
  /** Why this card cannot go there, or null if it can. */
  refusal: (card: T, to: C) => string | null;
  onMove: (card: T, to: C) => void;
  children: (card: T) => React.ReactNode;
};

/** Arrow keys step from column to column, not a few pixels at a time. */
const byColumn: KeyboardCoordinateGetter = (event, { context }) => {
  const { collisionRect, droppableRects, droppableContainers } = context;
  if (!collisionRect || (event.code !== "ArrowLeft" && event.code !== "ArrowRight")) return;
  event.preventDefault();
  const columns = droppableContainers
    .getEnabled()
    .flatMap((container) => droppableRects.get(container.id) ?? [])
    .sort((a, b) => a.left - b.left);
  const centre = collisionRect.left + collisionRect.width / 2;
  const next =
    event.code === "ArrowRight"
      ? columns.find((rect) => rect.left > centre)
      : columns.findLast((rect) => rect.left + rect.width < centre);
  return next && { x: next.left + 8, y: next.top + 44 };
};

// The pointer decides when there is one; with the keyboard, the overlap does.
const underPointer: CollisionDetection = (args) => {
  if (args.pointerCoordinates) return pointerWithin(args);
  const overlapping = rectIntersection(args);
  return overlapping.length > 0 ? overlapping : closestCenter(args);
};

function ColumnAreaInner<C extends string>({
  column,
  count,
  dragging,
  from,
  reason,
  children,
}: {
  column: Column<C>;
  count: number;
  dragging: boolean;
  from: boolean;
  reason: string | null;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const headingId = useId();
  const refused = dragging && !from && reason !== null;
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={headingId}
      className={cn(
        "flex w-64 shrink-0 grow flex-col gap-2 rounded-xl border bg-muted/70 p-2 transition-colors",
        dragging && !from && !refused && "border-dashed border-primary",
        isOver && !refused && !from && "bg-accent",
        refused && "bg-muted/30",
      )}
    >
      <div className="sticky top-0 z-10 flex items-center gap-2 rounded-md bg-muted/95 px-1 py-1 backdrop-blur-xs">
        <span aria-hidden="true" className={cn("size-2.5 rounded-full", column.marker)} />
        <h3 id={headingId} className="font-heading text-sm font-semibold">
          {column.label}
        </h3>
        <span className="ml-auto text-sm text-muted-foreground tabular-nums">{count}</span>
      </div>
      {refused && (
        <p className="rounded-md border border-dashed bg-card px-2 py-1.5 text-xs text-muted-foreground">
          {reason}
        </p>
      )}
      <ul
        className={cn(
          "flex max-h-[calc(100vh-18rem)] min-h-16 flex-col gap-2 overflow-y-auto overscroll-contain",
          refused && "opacity-50",
        )}
      >
        {children}
      </ul>
    </section>
  );
}

const ColumnArea = memo(ColumnAreaInner) as typeof ColumnAreaInner;

function CardShellInner<C extends string>({
  id,
  title,
  columns,
  current,
  refusal,
  onMove,
  children,
}: {
  id: string;
  title: string;
  columns: Column<C>[];
  current: C;
  refusal: (to: C) => string | null;
  onMove: (to: C) => void;
  children: React.ReactNode;
}) {
  const { setNodeRef, setActivatorNodeRef, listeners, attributes, isDragging } = useDraggable({ id });
  return (
    <li
      ref={setNodeRef}
      aria-label={title}
      {...listeners}
      className={cn(
        "group/card flex cursor-grab flex-col gap-2 rounded-lg border bg-card p-3 text-sm shadow-xs",
        isDragging && "opacity-40",
      )}
    >
      <div className="flex items-start gap-1">
        <div className="flex min-w-0 grow flex-col gap-2">{children}</div>
        <div className="-mt-1 -mr-1.5 flex shrink-0 flex-col items-center opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
          <Button
            ref={setActivatorNodeRef}
            variant="ghost"
            size="icon-sm"
            className="cursor-grab touch-none"
            {...attributes}
            aria-label={`Drag ${title}`}
          >
            <GripVertical aria-hidden="true" />
          </Button>
          {/* The same moves without dragging, for touch and keyboard. Not modal, so
              nothing that can still be tabbed to is hidden from screen readers. */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${title} to…`}
                // The menu button is not a place to start dragging from.
                onMouseDown={(event) => event.stopPropagation()}
                onTouchStart={(event) => event.stopPropagation()}
              >
                <ArrowRightLeft aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Move to…</DropdownMenuLabel>
                {columns
                  .filter((column) => column.id !== current)
                  .map((column) => {
                    const reason = refusal(column.id);
                    return (
                      <DropdownMenuItem
                        key={column.id}
                        disabled={reason !== null}
                        onSelect={() => onMove(column.id)}
                        className="flex-col items-start gap-0"
                      >
                        <span>{column.label}</span>
                        {reason && <span className="text-xs">{reason}</span>}
                      </DropdownMenuItem>
                    );
                  })}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </li>
  );
}

const CardShell = memo(CardShellInner) as typeof CardShellInner;

export function Kanban<T, C extends string>({
  label,
  columns,
  cards,
  idOf,
  titleOf,
  columnOf,
  refusal,
  onMove,
  children,
}: Props<T, C>) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = cards.find((card) => idOf(card) === activeId);
  const dndId = useId();
  const sensors = useSensors(
    // A little movement first, so that clicks on links and buttons stay clicks.
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: byColumn }),
  );

  const groupedByColumn = useMemo(() => {
    const map = new Map<C, T[]>();
    for (const column of columns) {
      map.set(column.id, []);
    }
    for (const card of cards) {
      const col = columnOf(card);
      const list = map.get(col);
      if (list) list.push(card);
    }
    return map;
  }, [cards, columns, columnOf]);

  const cardTitle = (id: string | number) => {
    const card = cards.find((c) => idOf(c) === id);
    return card ? titleOf(card) : "The card";
  };
  const place = (id: string | number, over: string | number) => {
    const card = cards.find((c) => idOf(c) === id);
    const column = columns.find((c) => c.id === over);
    if (!card || !column) return "";
    if (columnOf(card) === column.id) return `${column.label}, where it is now`;
    const reason = refusal(card, column.id);
    return reason ? `${column.label}, not possible: ${reason}` : column.label;
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${cardTitle(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `Over ${place(active.id, over.id)}.` : "Not over a column."),
    onDragEnd: ({ active, over }) =>
      over ? `Dropped on ${place(active.id, over.id)}.` : `${cardTitle(active.id)} put back.`,
    onDragCancel: ({ active }) => `${cardTitle(active.id)} put back.`,
  };

  function drop({ active, over }: DragEndEvent) {
    setActiveId(null);
    const card = cards.find((c) => idOf(c) === active.id);
    const to = columns.find((c) => c.id === over?.id)?.id;
    if (!card || !to || columnOf(card) === to || refusal(card, to) !== null) return;
    onMove(card, to);
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={underPointer}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            "Press space to pick up the card, use the left and right arrows to choose a column, then press space to drop it or escape to cancel.",
        },
      }}
      onDragStart={({ active }) => setActiveId(String(active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={drop}
    >
      <div
        role="region"
        aria-label={label}
        tabIndex={0}
        className={cn(
          "flex items-start gap-3 overflow-x-auto overscroll-x-contain pb-3",
          active !== undefined && "select-none",
        )}
      >
        {columns.map((column) => {
          const own = groupedByColumn.get(column.id) ?? [];
          return (
            <ColumnArea
              key={column.id}
              column={column}
              count={own.length}
              dragging={active !== undefined}
              from={active !== undefined && columnOf(active) === column.id}
              reason={active === undefined ? null : refusal(active, column.id)}
            >
              {own.map((card) => (
                <CardShell
                  key={idOf(card)}
                  id={idOf(card)}
                  title={titleOf(card)}
                  columns={columns}
                  current={column.id}
                  refusal={(to) => refusal(card, to)}
                  onMove={(to) => onMove(card, to)}
                >
                  {children(card)}
                </CardShell>
              ))}
            </ColumnArea>
          );
        })}
      </div>
      <DragOverlay dropAnimation={null}>
        {active && (
          <div className="w-60 cursor-grabbing rounded-lg border border-primary bg-card p-3 text-sm font-semibold shadow-lg">
            <p className="truncate">{titleOf(active)}</p>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
