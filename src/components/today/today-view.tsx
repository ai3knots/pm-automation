"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";

import { UnmatchedEmail } from "@/components/agent/unmatched-email";
import { ClientAuditChat } from "@/components/ai/client-audit-chat";
import { DueDate } from "@/components/due-date";
import { FormError } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Mentions } from "@/components/my-work/mentions";
import { MyBoards, MyProjects } from "@/components/my-work/my-projects";
import { TaskStageBadge } from "@/components/status";
import { TaskStageButton } from "@/components/tasks/task-stage-button";
import type { InReviewItem, MyWorkPageDto } from "@/lib/account-work";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import type { MyTaskDto } from "@/lib/domain";
import { needsYou } from "@/lib/queue";
import type { TodayDto } from "@/lib/today";

import { ClientNeeds } from "./client-needs";
import { DueNow } from "./due-now";
import { HeldHandoffs } from "./held-handoffs";

/** Client work back from the team: check it, then send it to the client from its card. */
function InReview({ items }: { items: InReviewItem[] }) {
  if (items.length === 0) return null;
  return (
    <Section title={`To check and send (${items.length})`}>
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
              {item.since && <span>Since {formatDate(item.since)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Tasks({ tasks, today, stages = false }: { tasks: MyTaskDto[]; today: string; stages?: boolean }) {
  return (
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
              {stages && <TaskStageBadge stage={task.stage} />}
            </span>
          </div>
          {task.canFinish && (
            <TaskStageButton taskId={task.id} taskTitle={task.title} to="completed" label="Complete" />
          )}
        </li>
      ))}
    </ul>
  );
}

/** What is not for today, one click away. */
function Later({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 font-semibold text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
        {title}
      </summary>
      <div className="mt-3 rounded-xl border bg-card p-4">{children}</div>
    </details>
  );
}

/**
 * The first page everyone sees. Account management also gets who needs them and a chat about all
 * their clients; without that, the rest keeps its place.
 */
export function TodayView({
  initialWork,
  initialToday,
  timeZone,
}: {
  initialWork: MyWorkPageDto;
  /** Null for someone without clients of their own. */
  initialToday: TodayDto | null;
  timeZone: string;
}) {
  const work = useQuery({
    queryKey: ["projects", "my-work"],
    queryFn: () => api<MyWorkPageDto>("/my-work"),
    initialData: initialWork,
  });
  const today = useQuery({
    // Under "clients", so whatever changes a client refreshes this too.
    queryKey: ["clients", "today"],
    queryFn: () => api<TodayDto>("/today"),
    initialData: initialToday ?? undefined,
    enabled: initialToday !== null,
    // The agent works in the background, so what it leaves shows without a reload.
    refetchInterval: 60_000,
  });
  const { data } = work;
  const clients = today.data?.clients;

  const { due, others } = useMemo(() => {
    const queue = needsYou(data);
    const queued = new Set(queue.map((i) => i.id));
    // A concern shown with its client is not said twice.
    const shown = new Set((clients ?? []).flatMap((c) => c.concerns.map((concern) => concern.id)));
    return { due: queue.filter((i) => !shown.has(i.id)), others: data.tasks.filter((t) => !queued.has(t.id)) };
  }, [data, clients]);

  return (
    // The page is exactly the window under the top bar, so only its middle scrolls.
    <div data-wide data-fill className="flex h-[calc(100dvh-3rem)] min-h-0 flex-col">
      <div className="flex flex-wrap items-baseline gap-x-3 border-b px-4 py-2.5 sm:px-6">
        <h1 className="font-heading text-lg font-semibold">Today</h1>
        <p className="text-sm text-muted-foreground">{formatDate(data.today)}</p>
      </div>
      {today.data ? (
        <ClientAuditChat
          clientId={null}
          timeZone={timeZone}
          waiting={today.data.clients.length + due.length}
          opening={
            <div className="flex flex-col gap-6">
              <FormError error={today.error ?? work.error} />
              <HeldHandoffs timeZone={timeZone} />
              <ClientNeeds data={today.data} />
              <DueNow items={due} />
              <InReview items={data.inReview} />
              <Mentions mentions={data.mentions} />
              <UnmatchedEmail timeZone={timeZone} />
              {others.length > 0 && (
                <Later title={`My other tasks (${others.length})`}>
                  <Tasks tasks={others} today={data.today} />
                </Later>
              )}
              {data.projects.length > 0 && (
                <Later title={`My books (${data.projects.length})`}>
                  <MyProjects projects={data.projects} today={data.today} />
                </Later>
              )}
            </div>
          }
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6">
            <FormError error={work.error} />
            <DueNow items={due} />
            <Mentions mentions={data.mentions} />
            {(others.length > 0 || due.length === 0) && (
              <Section title={`My tasks (${others.length})`}>
                {others.length > 0 ? (
                  <Tasks tasks={others} today={data.today} stages />
                ) : (
                  <p className="text-muted-foreground">You have no open tasks. Cards given to you appear here.</p>
                )}
              </Section>
            )}
            <MyBoards boards={data.boards} />
          </div>
        </div>
      )}
    </div>
  );
}
