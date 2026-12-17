"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BadgeDollarSign, Users } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { DueDate } from "@/components/due-date";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ProjectMark } from "@/components/projects/project-mark";
import { PriorityBadge, ProjectStateBadge, TaskStageBadge } from "@/components/status";
import { ClientBadges } from "@/components/tasks/client-badges";
import { TaskStageButton } from "@/components/tasks/task-stage-button";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import type { MyWorkDto } from "@/lib/domain";

import { Mentions } from "./mentions";

type TaskFilter = "all" | "overdue" | "high";

/** My work for someone limited to task work: their cards, and the boards they are on. */
export function TaskWorkView({
  initialWork,
  canLeads = false,
  canSales = false,
}: {
  initialWork: MyWorkDto;
  canLeads?: boolean;
  canSales?: boolean;
}) {
  const [filter, setFilter] = useState<TaskFilter>("all");
  const { data, error } = useQuery({
    queryKey: ["projects", "my-work"],
    queryFn: () => api<MyWorkDto>("/my-work"),
    initialData: initialWork,
  });

  const filteredTasks = useMemo(() => {
    if (filter === "overdue") return data.tasks.filter((t) => t.overdue);
    if (filter === "high") return data.tasks.filter((t) => t.priority === "high" || t.priority === "urgent");
    return data.tasks;
  }, [data.tasks, filter]);

  const showSalesDesk = canLeads && data.tasks.length === 0 && data.boards.length === 0;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title="My work" description={`Today is ${formatDate(data.today)}.`} />
      <FormError error={error} />
      <Mentions mentions={data.mentions} />

      {showSalesDesk ? (
        <Section
          title="Sales desk"
          description="Your role focuses on leads and deals rather than production cards."
        >
          <div className="flex flex-wrap gap-3">
            <Button asChild>
              <Link href="/leads">
                <Users data-icon="inline-start" aria-hidden="true" />
                Open Leads
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Link>
            </Button>
            {canSales && (
              <Button asChild variant="outline">
                <Link href="/sales">
                  <BadgeDollarSign data-icon="inline-start" aria-hidden="true" />
                  Sales &amp; Billing
                </Link>
              </Button>
            )}
          </div>
        </Section>
      ) : (
        <>
          <Section
            title={`My tasks (${data.tasks.length})`}
            actions={
              data.tasks.length > 0 ? (
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  value={filter}
                  onValueChange={(v) => v && setFilter(v as TaskFilter)}
                >
                  <ToggleGroupItem value="all">All</ToggleGroupItem>
                  <ToggleGroupItem value="overdue">Overdue</ToggleGroupItem>
                  <ToggleGroupItem value="high">High+</ToggleGroupItem>
                </ToggleGroup>
              ) : undefined
            }
          >
            {filteredTasks.length === 0 ? (
              <EmptyState
                title={data.tasks.length === 0 ? "You have no open tasks." : "No tasks match this filter."}
                description={
                  data.tasks.length === 0
                    ? "Tasks assigned to you will appear here."
                    : "Try switching back to All tasks."
                }
              />
            ) : (
              <ul className="divide-y">
                {filteredTasks.map((task) => (
                  <li
                    key={task.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 grow basis-64 flex-col gap-1">
                      <Link
                        href={`/projects/${task.projectId}/tasks/${task.id}`}
                        className="font-semibold wrap-anywhere hover:underline"
                      >
                        {task.title}
                      </Link>
                      <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        <span className="wrap-anywhere">{task.bookTitle}</span>
                        <DueDate
                          date={task.dueDate}
                          overdue={task.overdue}
                          dueToday={task.dueDate === data.today}
                        />
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        <TaskStageBadge stage={task.stage} />
                        <ClientBadges card={task} />
                        <PriorityBadge priority={task.priority} />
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
          <Section title={`My projects (${data.boards.length})`}>
            {data.boards.length === 0 ? (
              <p className="text-muted-foreground">
                You are not on a project yet. You join one when you are given a card.
              </p>
            ) : (
              <ul className="divide-y">
                {data.boards.map((project) => (
                  <li key={project.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <ProjectMark icon={project.icon} color={project.color} />
                    <div className="flex min-w-0 grow flex-col">
                      <Link
                        href={`/projects/${project.id}/tasks`}
                        className="font-heading font-semibold wrap-anywhere hover:underline"
                      >
                        {project.bookTitle}
                      </Link>
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {project.openCards === 1 ? "1 open card" : `${project.openCards} open cards`}
                      </span>
                    </div>
                    {project.state !== "active" && <ProjectStateBadge state={project.state} />}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
