import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { HealthBadge, ProjectStateBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { WaitingOn } from "@/components/waiting-on";
import { type BoardProjectDto, nothingWaits } from "@/lib/board";
import { workTitle, STAGE_LABELS } from "@/lib/domain";

import { ProjectMark } from "./project-mark";

/** Projects one under another: which book, where it is, and what it waits on. */
export function ProjectRows({
  projects,
  hideClient = false,
}: {
  projects: BoardProjectDto[];
  /** Under a client's own heading the name is not repeated on each book. */
  hideClient?: boolean;
}) {
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {projects.map(({ project, bottleneck, waiting, overdue, health }) => (
        <li
          key={project.id}
          className="grid gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1.7fr)] [content-visibility:auto] [contain-intrinsic-size:auto_108px]"
        >
          <div className="flex min-w-0 items-start gap-3">
            <ProjectMark icon={project.icon} color={project.color} />
            <div className="flex min-w-0 flex-col items-start gap-0.5">
              <Link
                href={`/projects/${project.id}`}
                className="font-heading text-base font-semibold wrap-anywhere hover:underline"
              >
                {project.bookTitle}
              </Link>
              {!hideClient && project.clientId && (
                <Link
                  href={`/clients/${project.clientId}`}
                  className="wrap-anywhere text-muted-foreground hover:underline"
                >
                  {project.clientName}
                </Link>
              )}
              {project.tags.length > 0 && (
                <ul aria-label="Tags" className="mt-1 flex flex-wrap gap-1">
                  {project.tags.map((tag) => (
                    <li key={tag} className="min-w-0">
                      <Badge variant="secondary" className="h-auto whitespace-normal wrap-anywhere">
                        {tag}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span className="font-semibold">{STAGE_LABELS[project.stage]}</span>
            {project.state !== "active" && <ProjectStateBadge state={project.state} />}
            {health && <HealthBadge rating={health.rating} />}
            <span className="text-xs wrap-anywhere text-muted-foreground">
              PM: {project.pmName ?? "not assigned"}
            </span>
            <span className="text-xs wrap-anywhere text-muted-foreground">
              AM: {project.amName ?? "not assigned"}
              {project.additionalAms.length > 0 &&
                `, with ${project.additionalAms.map((person) => person.name).join(", ")}`}
            </span>
          </div>
          {bottleneck ? (
            <div className="grid min-w-0 content-start gap-x-4 gap-y-1.5 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col items-start gap-1">
                <Link
                  href={`/projects/${project.id}/tasks/${bottleneck.id}`}
                  className="font-semibold wrap-anywhere text-primary hover:underline"
                >
                  {workTitle(bottleneck)}
                </Link>
                <WaitingOn item={bottleneck} />
              </div>
              <div className="flex min-w-0 flex-col items-start gap-1">
                <span className="flex flex-wrap items-center gap-x-1.5">
                  <span className="text-muted-foreground">Due</span>
                  <DueDate date={bottleneck.dueDate} overdue={bottleneck.overdue} />
                </span>
                {waiting > 1 && (
                  <span className="text-xs text-muted-foreground">+{waiting - 1} more waiting</span>
                )}
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground">
              {nothingWaits({ project, bottleneck, waiting, overdue, health })}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
