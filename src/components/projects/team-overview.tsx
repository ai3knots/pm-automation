"use client";

import { useQuery } from "@tanstack/react-query";
import { Layers } from "lucide-react";
import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { Section } from "@/components/layout/section";
import { ClientStatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import { STATE_LABELS, type TaskBoardDto } from "@/lib/domain";
import { isClosedStage } from "@/lib/task-board";

import { ProjectHeading } from "./project-heading";
import { ProjectStage } from "./project-stage";

/** The Overview for the team: the same page, without the client, prices, health or calls. */
export function TeamOverview({ initialBoard }: { initialBoard: TaskBoardDto }) {
  const { id } = initialBoard.project;
  const { data, error } = useQuery({
    queryKey: ["projects", id, "board"],
    queryFn: () => api<TaskBoardDto>(`/projects/${id}/board`),
    initialData: initialBoard,
  });
  const { project, tasks } = data;
  // Only the cards they may read are sent, so only those can be opened.
  const readable = new Set(tasks.map((t) => t.id));
  const open = tasks.filter((t) => !isClosedStage(t.stage)).length;
  const date = (value: string | null) => (value ? formatDate(value) : "Not set");

  return (
    <div className="flex flex-col gap-6">
      <ProjectHeading project={project} />
      <FormError error={error} />
      <ProjectStage
        project={project}
        facts={[
          ["State", STATE_LABELS[project.state]],
          ["Project Manager", project.pmName ?? "Not assigned"],
          [project.amNames.length > 1 ? "Account Managers" : "Account Manager", project.amNames.join(", ") || "Not assigned"],
          ["Start date", date(project.startDate)],
          ["End date", date(project.endDate)],
        ]}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Section title="Client work">
          {project.clientWork.length === 0 ? (
            <EmptyState icon={Layers} title="No client work yet." />
          ) : (
            <ul className="divide-y">
              {project.clientWork.map((d) => (
                <li
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-4 first:pt-0 last:pb-0"
                >
                  {readable.has(d.id) ? (
                    <Link
                      href={`/projects/${id}/tasks/${d.id}`}
                      className="font-heading font-semibold wrap-anywhere hover:underline"
                    >
                      {d.title}
                    </Link>
                  ) : (
                    <span className="font-heading font-semibold wrap-anywhere">{d.title}</span>
                  )}
                  <span className="flex flex-wrap items-center gap-3 text-sm">
                    <ClientStatusBadge status={d.status} />
                    <DueDate date={d.dueDate} overdue={d.overdue} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <div className="flex min-w-0 flex-col gap-6">
          {(project.description || project.tags.length > 0) && (
            <Section title="About this project">
              {project.description && (
                <p className="text-sm wrap-anywhere whitespace-pre-wrap">{project.description}</p>
              )}
              {project.tags.length > 0 && (
                <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
                  {project.tags.map((tag) => (
                    <li key={tag}>
                      <Badge variant="secondary">{tag}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}
          <Section
            title="Tasks"
            actions={
              <Button asChild variant="outline" size="sm">
                <Link href={`/projects/${id}/tasks`}>Open the board</Link>
              </Button>
            }
          >
            <p className="text-sm text-muted-foreground tabular-nums">
              {tasks.length === 0 ? "No tasks for you here yet." : `${open} open · ${tasks.length} total`}
            </p>
          </Section>
          <Section
            title="Files"
            actions={
              <Button asChild variant="outline" size="sm">
                <Link href={`/projects/${id}/files`}>View all files</Link>
              </Button>
            }
          >
            <p className="text-sm text-muted-foreground">Browse what is attached to your cards.</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
