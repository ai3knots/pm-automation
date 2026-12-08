"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { FormError } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ProjectMark } from "@/components/projects/project-mark";
import { PriorityBadge, ProjectStateBadge, TaskStageBadge } from "@/components/status";
import { ClientBadges } from "@/components/tasks/client-badges";
import { TaskStageButton } from "@/components/tasks/task-stage-button";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import type { MyWorkDto } from "@/lib/domain";

import { Mentions } from "./mentions";

/** My work for someone limited to task work: their cards, and the boards they are on. */
export function TaskWorkView({ initialWork }: { initialWork: MyWorkDto }) {
  const { data, error } = useQuery({
    queryKey: ["projects", "my-work"],
    queryFn: () => api<MyWorkDto>("/my-work"),
    initialData: initialWork,
  });

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title="My work" description={`Today is ${formatDate(data.today)}.`} />
      <FormError error={error} />
      <Mentions mentions={data.mentions} />
      <Section title="My tasks">
        {data.tasks.length === 0 ? (
          <p className="text-muted-foreground">You have no open tasks.</p>
        ) : (
          <ul className="divide-y">
            {data.tasks.map((task) => (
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
      <Section title="My projects">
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
                  <span className="text-sm text-muted-foreground">
                    {project.openCards === 1 ? "1 open card" : `${project.openCards} open cards`}
                  </span>
                </div>
                {project.state !== "active" && <ProjectStateBadge state={project.state} />}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
