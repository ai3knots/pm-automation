"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Diamond } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import type { TaskDto } from "@/lib/domain";
import { isClosedStage } from "@/lib/task-board";
import { cn } from "@/lib/utils";

type CalendarMode = "month" | "two_weeks";

const monthYearFmt = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const shortMonthDayFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const weekdayFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  timeZone: "UTC",
});

// 2024-01-01 is a Monday.
const WEEKDAYS = Array.from({ length: 7 }, (_, i) =>
  weekdayFmt.format(new Date(Date.UTC(2024, 0, 1 + i))),
);

const MAX_DAY_CARDS = 4;

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function toYmd(year: number, monthIndex: number, day: number): string {
  const d = new Date(Date.UTC(year, monthIndex, day));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function parseYmd(ymd: string): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split("-").map(Number);
  return { year: y, month: m - 1, day: d };
}

function addDaysYmd(ymd: string, delta: number): string {
  const { year, month, day } = parseYmd(ymd);
  return toYmd(year, month, day + delta);
}

function startOfWeekMondayYmd(ymd: string): string {
  const { year, month, day } = parseYmd(ymd);
  const d = new Date(Date.UTC(year, month, day));
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  return addDaysYmd(ymd, -dow);
}

function buildMonthGrid(anchorYmd: string): { days: string[]; monthIndex: number; label: string } {
  const { year, month } = parseYmd(anchorYmd);
  const firstOfMonth = toYmd(year, month, 1);
  const gridStart = startOfWeekMondayYmd(firstOfMonth);
  const days = Array.from({ length: 42 }, (_, i) => addDaysYmd(gridStart, i));
  return {
    days,
    monthIndex: month,
    label: monthYearFmt.format(new Date(Date.UTC(year, month, 1))),
  };
}

function buildTwoWeekGrid(anchorYmd: string): { days: string[]; label: string } {
  const start = startOfWeekMondayYmd(anchorYmd);
  const days = Array.from({ length: 14 }, (_, i) => addDaysYmd(start, i));
  const end = days[days.length - 1];
  const s = parseYmd(start);
  const e = parseYmd(end);
  const startDate = new Date(Date.UTC(s.year, s.month, s.day));
  const endDate = new Date(Date.UTC(e.year, e.month, e.day));
  const label = `${shortMonthDayFmt.format(startDate)} – ${shortMonthDayFmt.format(endDate)}, ${e.year}`;
  return { days, label };
}

function isCardReadOnly(task: TaskDto): boolean {
  return task.stage === "cancelled" || ("archivedAt" in task && Boolean(task.archivedAt));
}

function QuickReschedulePopover({
  task,
  pending,
  onReschedule,
}: {
  task: TaskDto;
  pending: boolean;
  onReschedule: (dueDate: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(task.dueDate ?? "");

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setDate(task.dueDate ?? "");
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Reschedule ${task.title}`}
          className="size-6 shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <CalendarIcon className="size-3" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60">
        <div className="flex flex-col gap-3">
          <Field className="gap-1.5">
            <FieldLabel htmlFor={`reschedule-${task.id}`}>Due date</FieldLabel>
            <Input
              id={`reschedule-${task.id}`}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <div className="flex items-center justify-between gap-2">
            {task.dueDate ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => {
                  setOpen(false);
                  onReschedule(null);
                }}
              >
                Clear
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="button"
              size="sm"
              disabled={pending || !date || date === task.dueDate}
              onClick={() => {
                setOpen(false);
                onReschedule(date);
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

type RescheduleVars = {
  id: string;
  title: string;
  from: string | null;
  dueDate: string | null;
  undo?: boolean;
};

type HeldTasks = { tasks: TaskDto[] };

export function TaskCalendar({
  tasks,
  today,
  queryKey,
  showBook = false,
  targetDates = [],
}: {
  tasks: TaskDto[];
  today: string;
  queryKey: readonly unknown[];
  showBook?: boolean;
  targetDates?: { date: string; label: string }[];
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<CalendarMode>("month");
  const [anchor, setAnchor] = useState<string>(today);
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dropDay, setDropDay] = useState<string | null>(null);

  const reschedule = useMutation({
    mutationFn: ({ id, dueDate }: RescheduleVars) =>
      api(`/tasks/${id}`, { method: "PATCH", body: { dueDate } }),
    onMutate: async ({ id, dueDate }) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<HeldTasks>(queryKey);
      if (previous) {
        queryClient.setQueryData<HeldTasks>(queryKey, {
          ...previous,
          tasks: previous.tasks.map((task) =>
            task.id === id
              ? {
                  ...task,
                  dueDate,
                  overdue: Boolean(dueDate && dueDate < today && !isClosedStage(task.stage)),
                }
              : task,
          ),
        });
      }
      return { previous };
    },
    onSuccess: (_data, vars) => {
      const msg = vars.dueDate ? "Due date updated" : "Due date cleared";
      if (vars.undo) {
        toast.success(msg);
      } else {
        toast.success(msg, {
          duration: 8000,
          action: {
            label: "Undo",
            onClick: () =>
              reschedule.mutate({
                id: vars.id,
                title: vars.title,
                from: vars.dueDate,
                dueDate: vars.from,
                undo: true,
              }),
          },
        });
      }
    },
    onError: (err: Error, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous);
      }
      toast.error(err.message);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const grid = useMemo(() => {
    if (mode === "month") return buildMonthGrid(anchor);
    const two = buildTwoWeekGrid(anchor);
    return { ...two, monthIndex: -1 };
  }, [mode, anchor]);

  const byDate = useMemo(() => {
    const map = new Map<string, TaskDto[]>();
    for (const t of tasks) {
      if (!t.dueDate) continue;
      const list = map.get(t.dueDate) ?? [];
      list.push(t);
      map.set(t.dueDate, list);
    }
    return map;
  }, [tasks]);

  const targetsByDate = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const t of targetDates) {
      const list = map.get(t.date) ?? [];
      list.push(t.label);
      map.set(t.date, list);
    }
    return map;
  }, [targetDates]);

  const unscheduled = useMemo(() => tasks.filter((t) => !t.dueDate), [tasks]);

  function step(dir: -1 | 1) {
    if (mode === "month") {
      const { year, month } = parseYmd(anchor);
      setAnchor(toYmd(year, month + dir, 1));
    } else {
      setAnchor(addDaysYmd(anchor, dir * 14));
    }
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Previous period"
              onClick={() => step(-1)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setAnchor(today)}>
              Today
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="Next period"
              onClick={() => step(1)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
            <h3 className="ml-1 font-heading text-base font-semibold">{grid.label}</h3>
          </div>

          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            aria-label="Calendar range"
            value={mode}
            onValueChange={(value) => {
              if (value) setMode(value as CalendarMode);
            }}
          >
            <ToggleGroupItem value="month">Month</ToggleGroupItem>
            <ToggleGroupItem value="two_weeks">2 Weeks</ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="overflow-x-auto rounded-xl border bg-card">
          <div className="grid min-w-[700px] grid-cols-7 border-b bg-muted/40">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="border-r px-2 py-1.5 text-xs font-medium text-muted-foreground last:border-r-0"
              >
                {day}
              </div>
            ))}
          </div>
          <div className="grid min-w-[700px] grid-cols-7">
            {grid.days.map((ymd) => {
              const { month, day } = parseYmd(ymd);
              const inMonth = grid.monthIndex === -1 || month === grid.monthIndex;
              const isToday = ymd === today;
              const dayTasks = byDate.get(ymd) ?? [];
              const visibleTasks = dayTasks.slice(0, MAX_DAY_CARDS);
              const overflowCount = dayTasks.length - visibleTasks.length;
              const dayTargets = targetsByDate.get(ymd) ?? [];
              const isDropTarget = dropDay === ymd;

              return (
                <div
                  key={ymd}
                  onDragOver={(e) => {
                    if (!dragTaskId) return;
                    e.preventDefault();
                    if (dropDay !== ymd) setDropDay(ymd);
                  }}
                  onDragLeave={(e) => {
                    if (
                      !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                      dropDay === ymd
                    ) {
                      setDropDay(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData("text/plain") || dragTaskId;
                    setDragTaskId(null);
                    setDropDay(null);
                    if (!id) return;
                    const task = tasks.find((t) => t.id === id);
                    if (!task || task.dueDate === ymd || isCardReadOnly(task)) return;
                    reschedule.mutate({
                      id: task.id,
                      title: task.title,
                      from: task.dueDate,
                      dueDate: ymd,
                    });
                  }}
                  className={cn(
                    "flex min-h-28 flex-col gap-1 border-r border-b p-1.5 last:border-r-0",
                    !inMonth && "bg-muted/25 text-muted-foreground",
                    isDropTarget && "bg-accent/60 ring-2 ring-primary/40 ring-inset",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        "inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                        isToday && "bg-primary font-semibold text-primary-foreground",
                      )}
                    >
                      {day}
                    </span>
                    {dayTasks.length > 0 && (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {dayTasks.length}
                      </span>
                    )}
                  </div>

                  {dayTargets.map((label, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-1 rounded bg-theirs-surface px-1.5 py-0.5 text-[11px] font-medium text-theirs"
                      title={label}
                    >
                      <Diamond className="size-2.5 shrink-0 fill-theirs text-theirs" aria-hidden="true" />
                      <span className="truncate">{label}</span>
                    </div>
                  ))}

                  <div className="flex flex-col gap-1">
                    {visibleTasks.map((task) => {
                      const readOnly = isCardReadOnly(task);
                      return (
                        <div
                          key={task.id}
                          draggable={!readOnly}
                          onDragStart={(e) => {
                            if (readOnly) {
                              e.preventDefault();
                              return;
                            }
                            e.dataTransfer.setData("text/plain", task.id);
                            setDragTaskId(task.id);
                          }}
                          onDragEnd={() => {
                            setDragTaskId(null);
                            setDropDay(null);
                          }}
                          className={cn(
                            "group flex items-start gap-1 rounded-md border px-1.5 py-1 text-xs transition-colors hover:border-primary/50 hover:bg-accent/40",
                            task.overdue
                              ? "border-destructive/40 bg-alert-surface"
                              : "border-border bg-background",
                          )}
                        >
                          <Link
                            href={`/projects/${task.projectId}/tasks/${task.id}`}
                            className="flex min-w-0 flex-1 flex-col"
                          >
                            <span className="truncate font-medium group-hover:underline">
                              {task.title}
                            </span>
                            {showBook && (
                              <span className="truncate text-[11px] text-muted-foreground">
                                {task.bookTitle}
                              </span>
                            )}
                          </Link>
                          {!readOnly && (
                            <QuickReschedulePopover
                              task={task}
                              pending={reschedule.isPending}
                              onReschedule={(dueDate) =>
                                reschedule.mutate({
                                  id: task.id,
                                  title: task.title,
                                  from: task.dueDate,
                                  dueDate,
                                })
                              }
                            />
                          )}
                        </div>
                      );
                    })}

                    {overflowCount > 0 && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 justify-start px-1.5 text-xs text-muted-foreground"
                          >
                            +{overflowCount} more
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-64 p-2">
                          <div className="flex max-h-60 flex-col gap-1 overflow-y-auto">
                            {dayTasks.map((task) => (
                              <Link
                                key={task.id}
                                href={`/projects/${task.projectId}/tasks/${task.id}`}
                                className={cn(
                                  "flex flex-col rounded-md border px-2 py-1.5 text-xs hover:border-primary/50 hover:bg-accent/40",
                                  task.overdue
                                    ? "border-destructive/40 bg-alert-surface"
                                    : "border-border bg-background",
                                )}
                              >
                                <span className="truncate font-medium">{task.title}</span>
                                {showBook && (
                                  <span className="truncate text-[11px] text-muted-foreground">
                                    {task.bookTitle}
                                  </span>
                                )}
                              </Link>
                            ))}
                          </div>
                        </PopoverContent>
                      </Popover>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <aside className="flex flex-col gap-2 rounded-xl border bg-card p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 font-heading text-sm font-semibold">
            <CalendarIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            Unscheduled
          </h3>
          <Badge variant="secondary" className="tabular-nums">
            {unscheduled.length}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          Drag a card onto a day or use the calendar button to set its due date.
        </p>
        {unscheduled.length === 0 ? (
          <Empty className="border-0 py-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CalendarIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>All scheduled</EmptyTitle>
              <EmptyDescription>All visible cards have due dates.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="flex max-h-[32rem] flex-col gap-1.5 overflow-y-auto">
            {unscheduled.map((task) => {
              const readOnly = isCardReadOnly(task);
              return (
                <li
                  key={task.id}
                  draggable={!readOnly}
                  onDragStart={(e) => {
                    if (readOnly) {
                      e.preventDefault();
                      return;
                    }
                    e.dataTransfer.setData("text/plain", task.id);
                    setDragTaskId(task.id);
                  }}
                  onDragEnd={() => {
                    setDragTaskId(null);
                    setDropDay(null);
                  }}
                  className="group flex items-start gap-1 rounded-lg border bg-background p-2 text-xs hover:border-primary/50 hover:bg-accent/40"
                >
                  <Link
                    href={`/projects/${task.projectId}/tasks/${task.id}`}
                    className="flex min-w-0 flex-1 flex-col gap-0.5"
                  >
                    <span className="font-medium wrap-anywhere group-hover:underline">
                      {task.title}
                    </span>
                    {showBook && (
                      <span className="truncate text-[11px] text-muted-foreground">
                        {task.bookTitle}
                      </span>
                    )}
                  </Link>
                  {!readOnly && (
                    <QuickReschedulePopover
                      task={task}
                      pending={reschedule.isPending}
                      onReschedule={(dueDate) =>
                        reschedule.mutate({
                          id: task.id,
                          title: task.title,
                          from: task.dueDate,
                          dueDate,
                        })
                      }
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </aside>
    </div>
  );
}
