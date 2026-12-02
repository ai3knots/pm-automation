"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import {
  type ProjectStatusDto,
  STAGE_LABELS,
  STATE_LABELS,
  type StaffDeliverableDto,
  type TaskDto,
  type TimelineEntryDto,
  TIMELINE_KIND_LABELS,
} from "@/lib/domain";

import { DeliverablesSection } from "./deliverables-section";
import { ProjectForm } from "./project-form";
import { BottleneckCard, PackageCard } from "./project-summary";
import { TasksSection } from "./tasks-section";
import { TimelineSection } from "./timeline-section";

/** The status view: where is this book, and what happens next? */
export function ProjectDetail(props: {
  selfId: string;
  initialStatus: ProjectStatusDto;
  initialDeliverables: StaffDeliverableDto[];
  initialTasks: TaskDto[];
  initialTimeline: TimelineEntryDto[];
}) {
  const { id } = props.initialStatus.project;
  const status = useQuery({
    queryKey: ["projects", id, "status"],
    queryFn: () => api<ProjectStatusDto>(`/projects/${id}/status`),
    initialData: props.initialStatus,
  });
  const deliverables = useQuery({
    queryKey: ["projects", id, "deliverables"],
    queryFn: () => api<StaffDeliverableDto[]>(`/projects/${id}/deliverables`),
    initialData: props.initialDeliverables,
  });
  const tasks = useQuery({
    queryKey: ["projects", id, "tasks"],
    queryFn: () => api<TaskDto[]>(`/projects/${id}/tasks`),
    initialData: props.initialTasks,
  });
  const timeline = useQuery({
    queryKey: ["projects", id, "timeline"],
    queryFn: () => api<TimelineEntryDto[]>(`/projects/${id}/timeline`),
    initialData: props.initialTimeline,
  });
  const { project, bottleneck, recentClientSafeEntries, lastUpdatedAt, timeZone } = status.data;
  const waiting = status.data.deliverables.filter(
    (d) => d.status !== "approved" && d.waitingOn !== "nobody",
  ).length;

  return (
    <div className="grid gap-8">
      <div className="grid gap-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{project.bookTitle}</h1>
            <p className="text-muted-foreground">
              <Link className="hover:underline" href={`/clients/${project.clientId}`}>
                {project.clientName}
              </Link>
            </p>
          </div>
          <FormDialog title="Edit project" variant="outline">
            {(close) => <ProjectForm project={project} onSaved={close} />}
          </FormDialog>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          {[
            ["Stage", STAGE_LABELS[project.stage]],
            ["State", STATE_LABELS[project.state]],
            ["Genre", project.genre ?? "—"],
            ["Project Manager", project.pmName ?? "Not assigned"],
            ["Account Manager", project.amName ?? "Not assigned"],
            ["Last updated", formatDateTime(lastUpdatedAt, timeZone)],
          ].map(([term, value]) => (
            <div key={term}>
              <dt className="text-muted-foreground">{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <FormError error={status.error ?? deliverables.error ?? tasks.error ?? timeline.error} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <BottleneckCard
          bottleneck={bottleneck}
          internalNextStep={
            deliverables.data.find((d) => d.id === bottleneck?.id)?.internalNextStep ?? null
          }
          others={Math.max(waiting - 1, 0)}
        />
        <PackageCard project={project} />
      </div>

      <DeliverablesSection projectId={id} deliverables={deliverables.data} />

      <TasksSection projectId={id} selfId={props.selfId} tasks={tasks.data} />

      <section aria-labelledby="client-safe-heading" className="grid gap-3">
        <h2 id="client-safe-heading" className="text-lg font-semibold">
          Safe to tell the client
        </h2>
        {recentClientSafeEntries.length === 0 ? (
          <p className="text-muted-foreground">No client-safe entries.</p>
        ) : (
          <ul className="grid gap-2">
            {recentClientSafeEntries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-baseline gap-2">
                <Badge variant="secondary">{TIMELINE_KIND_LABELS[entry.kind]}</Badge>
                <span className="text-sm text-muted-foreground">
                  {formatDateTime(entry.occurredAt, timeZone)}
                </span>
                <span>{entry.summary}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <TimelineSection projectId={id} entries={timeline.data} timeZone={timeZone} />
    </div>
  );
}
