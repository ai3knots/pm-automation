"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Calendar, CalendarDays, CheckSquare, KanbanSquare, List, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { DueDate } from "@/components/due-date";
import { ConfirmButton } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { Segments } from "@/components/layout/segments";
import { PriorityBadge, TaskStageBadge } from "@/components/status";
import { ClientBadges } from "@/components/tasks/client-badges";
import { TaskCalendar } from "@/components/tasks/task-calendar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import type { StaffRole } from "@/lib/roles";
import {
  isClosedStage,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STAGE_LABELS,
  TASK_STAGES,
  type TaskPriority,
  type TaskStage,
} from "@/lib/task-board";
import { cn } from "@/lib/utils";
import type { BoardScope, WorkloadStripDto } from "@/server/boards";
import type { TaskWithMetaDto } from "@/server/tasks";

import { TaskKanban } from "./lazy";

export type BoardLayout = "board" | "calendar" | "list";

type TriageKey =
  | ""
  | "overdue"
  | "due_week"
  | "needs_assignment"
  | "qa_review"
  | "ready_client"
  | "waiting_client";

const TRIAGE_PILLS: { id: Exclude<TriageKey, "">; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "due_week", label: "Due this week" },
  { id: "needs_assignment", label: "Needs assignment" },
  { id: "qa_review", label: "In QA / Review" },
  { id: "ready_client", label: "Ready for Client" },
  { id: "waiting_client", label: "Waiting on client" },
];

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}

function buildHref(params: {
  scope: BoardScope;
  layout: BoardLayout;
  mine: boolean;
  triage?: string;
  owner?: string;
}) {
  const q = new URLSearchParams();
  if (params.scope !== "client") q.set("scope", params.scope);
  if (params.layout !== "board") q.set("layout", params.layout);
  if (params.mine) q.set("view", "mine");
  if (params.triage) q.set("triage", params.triage);
  if (params.owner) q.set("owner", params.owner);
  const s = q.toString();
  return s ? `/client-work?${s}` : "/client-work";
}

export function ClientWorkView({
  viewer,
  mine,
  scope,
  layout,
  initialTriage,
  initialOwner = "",
  today,
  initial,
  initialWorkload,
}: {
  viewer: { id: string; role: StaffRole };
  mine: boolean;
  scope: BoardScope;
  layout: BoardLayout;
  initialTriage: string;
  initialOwner?: string;
  today: string;
  initial: { tasks: TaskWithMetaDto[] };
  initialWorkload: WorkloadStripDto;
}) {
  const queryClient = useQueryClient();
  const [triage, setTriage] = useState<TriageKey>(
    (TRIAGE_PILLS.some((p) => p.id === initialTriage) ? initialTriage : "") as TriageKey,
  );
  const [ownerFilter, setOwnerFilter] = useState<string>(initialOwner);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [duePopoverOpen, setDuePopoverOpen] = useState(false);
  const [bulkDueDate, setBulkDueDate] = useState("");

  const needsAssignment = triage === "needs_assignment";
  const queryKey = ["projects", "operations-board", scope, mine, needsAssignment] as const;

  const { data, error } = useQuery({
    queryKey,
    queryFn: () =>
      api<{ tasks: TaskWithMetaDto[] }>(
        `/board?scope=${scope}&mine=${mine}&needs_assignment=${needsAssignment}`,
      ),
    initialData: needsAssignment === (initialTriage === "needs_assignment") ? initial : undefined,
    placeholderData: keepPreviousData,
  });

  const { data: workload } = useQuery({
    queryKey: ["board", "workload"],
    queryFn: () => api<WorkloadStripDto>("/board/workload"),
    initialData: initialWorkload,
  });

  const weekEnd = useMemo(() => addDaysYmd(today, 7), [today]);

  const ownerScopedTasks = useMemo(() => {
    const tasks = data?.tasks ?? [];
    if (!ownerFilter) return tasks;
    return tasks.filter(
      (card) => card.ownerId === ownerFilter || card.members.some((m) => m.id === ownerFilter),
    );
  }, [data?.tasks, ownerFilter]);

  const triageCounts = useMemo(() => {
    let overdue = 0;
    let dueWeek = 0;
    let qaReview = 0;
    let readyClient = 0;
    let waitingClient = 0;
    for (const card of ownerScopedTasks) {
      if (card.overdue) overdue++;
      if (card.dueDate && card.dueDate >= today && card.dueDate <= weekEnd && !isClosedStage(card.stage)) {
        dueWeek++;
      }
      if (card.stage === "review") qaReview++;
      if (card.stage === "ready") readyClient++;
      if (card.stage === "waiting") waitingClient++;
    }
    return {
      overdue,
      due_week: dueWeek,
      needs_assignment: needsAssignment ? ownerScopedTasks.length : null,
      qa_review: qaReview,
      ready_client: readyClient,
      waiting_client: waitingClient,
    } satisfies Record<Exclude<TriageKey, "">, number | null>;
  }, [ownerScopedTasks, today, weekEnd, needsAssignment]);

  const shown = useMemo(() => {
    return ownerScopedTasks.filter((card) => {
      if (triage === "overdue") return card.overdue;
      if (triage === "due_week") {
        return Boolean(
          card.dueDate &&
            card.dueDate >= today &&
            card.dueDate <= weekEnd &&
            !isClosedStage(card.stage),
        );
      }
      if (triage === "qa_review") return card.stage === "review";
      if (triage === "ready_client") return card.stage === "ready";
      if (triage === "waiting_client") return card.stage === "waiting";
      return true;
    });
  }, [ownerScopedTasks, triage, today, weekEnd]);

  const bulk = useMutation({
    mutationFn: (payload: {
      taskIds: string[];
      ownerId?: string;
      stage?: TaskStage;
      priority?: TaskPriority;
      dueDate?: string | null;
      archived?: boolean;
    }) => api<{ tasks: TaskWithMetaDto[] }>("/tasks/bulk", { method: "POST", body: payload }),
    onSuccess: (_res, vars) => {
      toast.success(`Updated ${vars.taskIds.length} card${vars.taskIds.length === 1 ? "" : "s"}`);
      setSelectedIds(new Set());
      setDuePopoverOpen(false);
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["board", "workload"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const bulkVars = bulk.isPending ? bulk.variables : undefined;
  const bulkOwnerPending = bulkVars?.ownerId !== undefined;
  const bulkStagePending = bulkVars?.stage !== undefined;
  const bulkPriorityPending = bulkVars?.priority !== undefined;
  const bulkDuePending = bulkVars?.dueDate !== undefined;
  const bulkArchivePending = bulkVars?.archived !== undefined;

  function toggleSelect(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function selectTriage(next: TriageKey) {
    const resolved = triage === next ? "" : next;
    setTriage(resolved);
    setAddress({ triage: resolved });
  }

  function selectOwner(next: string) {
    setOwnerFilter(next);
    setAddress({ owner: next });
  }

  const allShownSelected =
    shown.length > 0 && shown.every((card) => selectedIds.has(card.id));

  return (
    <div data-wide className="flex min-w-0 flex-col gap-5 pb-16">
      <PageHeader
        title="Operations board"
        description="Client deliverables and internal work across live projects."
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Segments
            label="Task scope"
            items={[
              {
                label: "Client work",
                href: buildHref({ scope: "client", layout, mine, triage, owner: ownerFilter }),
                selected: scope === "client",
              },
              {
                label: "All tasks",
                href: buildHref({ scope: "all", layout, mine, triage, owner: ownerFilter }),
                selected: scope === "all",
              },
              {
                label: "Internal",
                href: buildHref({ scope: "internal", layout, mine, triage, owner: ownerFilter }),
                selected: scope === "internal",
              },
            ]}
          />
          <Segments
            label="Whose work"
            items={[
              {
                label: "Everyone",
                href: buildHref({ scope, layout, mine: false, triage, owner: ownerFilter }),
                selected: !mine,
              },
              {
                label: "Mine",
                href: buildHref({ scope, layout, mine: true, triage, owner: ownerFilter }),
                selected: mine,
              },
            ]}
          />
        </div>

        <nav
          aria-label="Board layout"
          className="inline-flex items-center rounded-lg border bg-card p-0.5 text-sm"
        >
          {(
            [
              { id: "board", label: "Board", icon: KanbanSquare },
              { id: "calendar", label: "Calendar", icon: CalendarDays },
              { id: "list", label: "List", icon: List },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = layout === id;
            return (
              <Link
                key={id}
                href={buildHref({ scope, layout: id, mine, triage, owner: ownerFilter })}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {label}
              </Link>
            );
          })}
        </nav>
      </div>

      {workload.staff.length > 0 && (
        <section aria-label="Team workload" className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Owner workload
            </h2>
            {ownerFilter && (
              <button
                type="button"
                onClick={() => selectOwner("")}
                className="text-xs text-primary hover:underline"
              >
                Clear owner filter
              </button>
            )}
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {workload.staff.map((person) => {
              const active = ownerFilter === person.id;
              const pct = Math.min(
                100,
                Math.round((person.openHours / Math.max(1, workload.ceilingHours)) * 100),
              );
              const overloaded = person.openHours > workload.ceilingHours;
              return (
                <button
                  key={person.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectOwner(active ? "" : person.id)}
                  className={cn(
                    "flex shrink-0 items-center gap-2.5 rounded-xl border bg-card px-3 py-2 text-left text-xs transition-colors hover:border-primary/50",
                    active && "border-primary bg-accent/50 ring-1 ring-primary",
                  )}
                >
                  <div className="relative shrink-0">
                    <Avatar size="sm">
                      <AvatarFallback className="font-heading text-[11px] font-semibold">
                        {initialsOf(person.name)}
                      </AvatarFallback>
                    </Avatar>
                    {person.overdue > 0 && (
                      <span
                        title={`${person.overdue} overdue`}
                        className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-card bg-destructive"
                      >
                        <span className="sr-only">{person.overdue} overdue</span>
                      </span>
                    )}
                  </div>
                  <div className="flex min-w-24 flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="max-w-24 truncate font-medium">{person.name}</span>
                      <span
                        className={cn(
                          "tabular-nums",
                          overloaded ? "font-semibold text-destructive" : "text-muted-foreground",
                        )}
                      >
                        {person.openHours}h / {workload.ceilingHours}h
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          "h-full transition-[width]",
                          overloaded ? "bg-destructive" : "bg-primary",
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick triage">
        {TRIAGE_PILLS.map((pill) => {
          const active = triage === pill.id;
          const count = triageCounts[pill.id];
          return (
            <Button
              key={pill.id}
              type="button"
              variant={active ? "default" : "outline"}
              size="sm"
              aria-pressed={active}
              onClick={() => selectTriage(pill.id)}
              className="gap-1.5"
            >
              <span>{pill.label}</span>
              {count !== null && (
                <Badge
                  variant={active ? "secondary" : "outline"}
                  className="px-1.5 py-0 text-[11px] tabular-nums"
                >
                  {count}
                </Badge>
              )}
            </Button>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {shown.length} {shown.length === 1 ? "card" : "cards"}
        </span>
      </div>

      <FormError error={error} />

      {layout === "board" && (
        <TaskKanban
          viewer={viewer}
          queryKey={queryKey}
          cards={shown}
          showBook
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
        />
      )}

      {layout === "calendar" && (
        <TaskCalendar tasks={shown} today={today} queryKey={queryKey} showBook />
      )}

      {layout === "list" && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          {shown.length === 0 ? (
            <Empty className="border-0 py-10">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <List aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>No matching cards</EmptyTitle>
                <EmptyDescription>
                  No cards match the active scope, owner, or triage filters.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table className="min-w-[760px]">
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="w-10 px-3">
                    <Checkbox
                      checked={allShownSelected}
                      aria-label="Select all visible cards"
                      onCheckedChange={(checked) => {
                        if (checked === true) {
                          setSelectedIds(new Set(shown.map((c) => c.id)));
                        } else {
                          setSelectedIds(new Set());
                        }
                      }}
                    />
                  </TableHead>
                  <TableHead className="px-3">Card</TableHead>
                  <TableHead className="px-3">Project</TableHead>
                  <TableHead className="px-3">Stage</TableHead>
                  <TableHead className="px-3">Priority</TableHead>
                  <TableHead className="px-3">Owner</TableHead>
                  <TableHead className="px-3">Due</TableHead>
                  <TableHead className="px-3">Checklist</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((card) => (
                  <TableRow key={card.id}>
                    <TableCell className="px-3">
                      <Checkbox
                        checked={selectedIds.has(card.id)}
                        aria-label={`Select ${card.title}`}
                        onCheckedChange={(checked) => toggleSelect(card.id, checked === true)}
                      />
                    </TableCell>
                    <TableCell className="px-3 whitespace-normal">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/projects/${card.projectId}/tasks/${card.id}`}
                          className="font-medium wrap-anywhere hover:underline"
                        >
                          {card.title}
                        </Link>
                        <ClientBadges card={card} />
                      </div>
                    </TableCell>
                    <TableCell className="px-3 text-muted-foreground whitespace-normal wrap-anywhere">
                      {card.bookTitle}
                    </TableCell>
                    <TableCell className="px-3">
                      <TaskStageBadge stage={card.stage} />
                    </TableCell>
                    <TableCell className="px-3">
                      <PriorityBadge priority={card.priority} />
                    </TableCell>
                    <TableCell className="px-3">{card.ownerName}</TableCell>
                    <TableCell className="px-3">
                      {card.dueDate ? (
                        <DueDate date={card.dueDate} overdue={card.overdue} />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="px-3 tabular-nums">
                      {card.checklist.total > 0 ? (
                        <Badge variant="outline" className="gap-1 tabular-nums">
                          <CheckSquare className="size-3" aria-hidden="true" />
                          {card.checklist.done}/{card.checklist.total}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      )}

      {selectedIds.size > 0 && (
        <div
          role="region"
          aria-label="Bulk actions"
          data-save-bar
          className="sticky bottom-4 z-30 mx-auto flex w-full max-w-4xl flex-wrap items-center gap-2 rounded-xl border bg-popover/95 px-4 py-2.5 shadow-lg backdrop-blur-xs"
        >
          <span className="text-sm font-medium tabular-nums">
            {selectedIds.size} selected
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelectedIds(new Set())}
          >
            <X data-icon="inline-start" aria-hidden="true" />
            Clear
          </Button>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            {workload.staff.length > 0 && (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" size="sm" disabled={bulk.isPending}>
                    {bulkOwnerPending && (
                      <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
                    )}
                    Reassign owner
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-72 w-60 overflow-y-auto">
                  <DropdownMenuLabel>Assign to…</DropdownMenuLabel>
                  <DropdownMenuGroup>
                    {workload.staff.map((person) => (
                      <DropdownMenuItem
                        key={person.id}
                        onSelect={() =>
                          bulk.mutate({ taskIds: [...selectedIds], ownerId: person.id })
                        }
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{person.name}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {person.openHours}h
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" disabled={bulk.isPending}>
                  {bulkStagePending && (
                    <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
                  )}
                  Move stage
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>Move to…</DropdownMenuLabel>
                <DropdownMenuGroup>
                  {TASK_STAGES.map((stage) => (
                    <DropdownMenuItem
                      key={stage}
                      onSelect={() => bulk.mutate({ taskIds: [...selectedIds], stage })}
                    >
                      {TASK_STAGE_LABELS[stage]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" disabled={bulk.isPending}>
                  {bulkPriorityPending && (
                    <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
                  )}
                  Set priority
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuLabel>Priority…</DropdownMenuLabel>
                <DropdownMenuGroup>
                  {TASK_PRIORITIES.map((priority) => (
                    <DropdownMenuItem
                      key={priority}
                      onSelect={() => bulk.mutate({ taskIds: [...selectedIds], priority })}
                    >
                      {TASK_PRIORITY_LABELS[priority]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            <Popover open={duePopoverOpen} onOpenChange={setDuePopoverOpen}>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline" size="sm" disabled={bulk.isPending}>
                  {bulkDuePending ? (
                    <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
                  ) : (
                    <Calendar data-icon="inline-start" aria-hidden="true" />
                  )}
                  Set due date
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64">
                <div className="flex flex-col gap-3">
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="bulk-due-date">Due date</FieldLabel>
                    <Input
                      id="bulk-due-date"
                      type="date"
                      value={bulkDueDate}
                      onChange={(e) => setBulkDueDate(e.target.value)}
                    />
                  </Field>
                  <div className="flex items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={bulk.isPending}
                      onClick={() => bulk.mutate({ taskIds: [...selectedIds], dueDate: null })}
                    >
                      Clear date
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={bulk.isPending || !bulkDueDate}
                      onClick={() =>
                        bulk.mutate({ taskIds: [...selectedIds], dueDate: bulkDueDate })
                      }
                    >
                      Apply
                    </Button>
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            <ConfirmButton
              title={`Archive ${selectedIds.size} selected card${selectedIds.size === 1 ? "" : "s"}?`}
              description="Archived cards are hidden from active boards and calendars."
              confirm="Archive"
              confirmVariant="destructive"
              variant="outline"
              size="sm"
              disabled={bulk.isPending}
              onConfirm={() => bulk.mutate({ taskIds: [...selectedIds], archived: true })}
            >
              {bulkArchivePending ? (
                <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
              ) : (
                <Archive data-icon="inline-start" aria-hidden="true" />
              )}
              Archive
            </ConfirmButton>
          </div>
        </div>
      )}
    </div>
  );
}
