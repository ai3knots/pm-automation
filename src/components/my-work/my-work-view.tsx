"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";

import { BriefingList } from "@/components/ai/briefing-view";
import { DueDate } from "@/components/due-date";
import { FormError } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { TaskStageButton } from "@/components/tasks/task-stage-button";
import { NumberTicker } from "@/components/ui/number-ticker";
import type { InReviewItem, MyWorkPageDto } from "@/lib/account-work";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import type { MyTaskDto } from "@/lib/domain";
import { needsYou, type QueueItem } from "@/lib/queue";
import { cn } from "@/lib/utils";

import { Mentions } from "./mentions";
import { MyProjects } from "./my-projects";
import { NeedsYou } from "./needs-you";

type QueueFilter = "all" | "overdue" | "dueToday" | "attention";

function Count({
  label,
  value,
  problem,
  active,
  onClick,
}: {
  label: string;
  value: number;
  problem?: boolean;
  active: boolean;
  onClick: () => void;
}) {
  const [first] = useState(value);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex flex-col-reverse gap-0.5 bg-card px-4 py-3 text-left transition-colors hover:bg-muted/40",
        active && "bg-accent/50 ring-1 ring-inset ring-primary/40",
      )}
    >
      <span className="text-sm text-muted-foreground">{label}</span>
      <span
        className={cn(
          "font-heading text-2xl font-semibold tabular-nums",
          value === 0 ? "text-muted-foreground" : problem && "text-destructive",
        )}
      >
        <NumberTicker value={value} startValue={first} />
      </span>
    </button>
  );
}

function Summary({
  items,
  proposalTotal,
  filter,
  onFilter,
}: {
  items: QueueItem[];
  proposalTotal: number;
  filter: QueueFilter;
  onFilter: (next: QueueFilter) => void;
}) {
  const overdueCount = items.filter((i) => i.overdue).length;
  const dueTodayCount = items.filter((i) => i.dueToday).length;
  const attentionCount = items.filter((i) => i.kind === "concern").length + proposalTotal;

  const toggle = (target: QueueFilter) => onFilter(filter === target ? "all" : target);

  return (
    <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3">
      <Count
        label="Overdue"
        value={overdueCount}
        problem
        active={filter === "overdue"}
        onClick={() => toggle("overdue")}
      />
      <Count
        label="Due today"
        value={dueTodayCount}
        active={filter === "dueToday"}
        onClick={() => toggle("dueToday")}
      />
      <Count
        label="Concerns & suggestions"
        value={attentionCount}
        active={filter === "attention"}
        onClick={() => toggle("attention")}
      />
    </div>
  );
}

function Tasks({ tasks, today, queued }: { tasks: MyTaskDto[]; today: string; queued: number }) {
  return (
    <Section title={`My tasks (${tasks.length})`}>
      {tasks.length === 0 ? (
        <p className="text-muted-foreground">
          {queued > 0
            ? "Your other open tasks are all under Needs you."
            : "No open tasks. Add them from a project’s page or board."}
        </p>
      ) : (
        <ul className="divide-y">
          {tasks.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
                <Link
                  href={`/projects/${task.projectId}/tasks/${task.id}`}
                  className="font-semibold wrap-anywhere hover:underline"
                >
                  {task.title}
                </Link>
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <Link href={`/projects/${task.projectId}`} className="hover:underline">
                    {task.bookTitle}
                  </Link>
                  <DueDate date={task.dueDate} overdue={task.overdue} dueToday={task.dueDate === today} />
                </span>
              </div>
              {task.canFinish && (
                <TaskStageButton
                  taskId={task.id}
                  taskTitle={task.title}
                  to="completed"
                  label="Complete"
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Client work back from the team: check it, then send it to the client from its card. */
function InReview({ items }: { items: InReviewItem[] }) {
  if (items.length === 0) return null;
  return (
    <Section
      title={`In review, ready to send (${items.length})`}
      description="Check each one, then send it to the client from the file on its card."
    >
      <ul className="divide-y">
        {items.map((item) => (
          <li key={item.id} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0">
            <Link
              href={`/projects/${item.projectId}/tasks/${item.id}`}
              className="font-semibold wrap-anywhere hover:underline"
            >
              {item.title}
            </Link>
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <Link href={`/projects/${item.projectId}`} className="hover:underline">
                {item.bookTitle}
              </Link>
              {item.who && <span>{item.who}</span>}
              {item.since && <span>In review since {formatDate(item.since)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function MyWorkView({
  initialWork,
  timeZone,
}: {
  initialWork: MyWorkPageDto;
  timeZone?: string;
}) {
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const { data, error } = useQuery({
    queryKey: ["projects", "my-work"],
    queryFn: () => api<MyWorkPageDto>("/my-work"),
    initialData: initialWork,
  });

  const items = useMemo(() => needsYou(data), [data]);
  const queuedTasks = useMemo(
    () => new Set(items.filter((i) => i.kind === "task" || i.kind === "client").map((i) => i.id)),
    [items],
  );
  const visibleQueue = useMemo(() => {
    if (queueFilter === "overdue") return items.filter((i) => i.overdue);
    if (queueFilter === "dueToday") return items.filter((i) => i.dueToday);
    if (queueFilter === "attention") return items.filter((i) => i.kind === "concern" || i.kind === "proposals");
    return items;
  }, [items, queueFilter]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My work" description={`Today is ${formatDate(data.today)}.`} />
      <FormError error={error} />
      <Summary
        items={items}
        proposalTotal={data.proposals.reduce((sum, p) => sum + p.count, 0)}
        filter={queueFilter}
        onFilter={setQueueFilter}
      />
      <BriefingList briefings={data.briefings} timeZone={timeZone} />
      <NeedsYou
        items={visibleQueue}
        filterActive={queueFilter !== "all"}
        onClearFilter={() => setQueueFilter("all")}
      />
      <InReview items={data.inReview} />
      <Mentions mentions={data.mentions} />
      <Tasks
        tasks={data.tasks.filter((task) => !queuedTasks.has(task.id))}
        today={data.today}
        queued={queuedTasks.size}
      />
      <MyProjects projects={data.projects} today={data.today} />
    </div>
  );
}
