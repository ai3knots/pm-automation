import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { HealthBadge, ProjectStateBadge } from "@/components/status";
import { WaitingOn } from "@/components/waiting-on";
import type { BoardProjectDto } from "@/lib/board";
import { deliverableTitle, STAGE_LABELS } from "@/lib/domain";

/** Projects one under another: which book, where it is, and what it waits on. */
export function ProjectRows({ projects }: { projects: BoardProjectDto[] }) {
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {projects.map(({ project, bottleneck, waiting, health }) => (
        <li
          key={project.id}
          className="grid gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1.7fr)]"
        >
          <div className="flex min-w-0 flex-col items-start gap-0.5">
            <Link
              href={`/projects/${project.id}`}
              className="font-heading text-base font-semibold wrap-anywhere hover:underline"
            >
              {project.bookTitle}
            </Link>
            <Link
              href={`/clients/${project.clientId}`}
              className="wrap-anywhere text-muted-foreground hover:underline"
            >
              {project.clientName}
            </Link>
          </div>
          <div className="flex min-w-0 flex-col items-start gap-1">
            <span className="font-semibold">{STAGE_LABELS[project.stage]}</span>
            {project.state !== "active" && <ProjectStateBadge state={project.state} />}
            <HealthBadge rating={health.rating} />
            <span className="text-xs wrap-anywhere text-muted-foreground">
              PM: {project.pmName ?? "not assigned"}
            </span>
            <span className="text-xs wrap-anywhere text-muted-foreground">
              AM: {project.amName ?? "not assigned"}
            </span>
          </div>
          {bottleneck ? (
            <div className="grid min-w-0 content-start gap-x-4 gap-y-1.5 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col items-start gap-1">
                <Link
                  href={`/projects/${project.id}/deliverables/${bottleneck.id}`}
                  className="font-semibold wrap-anywhere text-primary hover:underline"
                >
                  {deliverableTitle(bottleneck)}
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
            <p className="text-muted-foreground">Nothing is waiting on anyone.</p>
          )}
        </li>
      ))}
    </ul>
  );
}
