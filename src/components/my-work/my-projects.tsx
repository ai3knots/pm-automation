import { FolderOpen } from "lucide-react";
import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { EmptyState } from "@/components/layout/empty-state";
import { Section } from "@/components/layout/section";
import { ProjectMark } from "@/components/projects/project-mark";
import { ProjectStateBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { WaitingOn } from "@/components/waiting-on";
import { type MyBoardDto, workTitle, STAGE_LABELS, type WorkProjectDto } from "@/lib/domain";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </div>
  );
}

function Project({ item, today }: { item: WorkProjectDto; today: string }) {
  const { project, bottleneck, otherBlockers, openTasks } = item;
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <ProjectMark icon={project.icon} color={project.color} />
          <Link
            href={`/projects/${project.id}`}
            className="font-heading font-semibold wrap-anywhere hover:underline"
          >
            {project.bookTitle}
          </Link>
          {project.state !== "active" && <ProjectStateBadge state={project.state} />}
        </div>
        <span className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
          <span>{project.clientName}</span>
          <span>{STAGE_LABELS[project.stage]}</span>
          <span className="tabular-nums">
            {openTasks} open task{openTasks === 1 ? "" : "s"}
          </span>
        </span>
      </div>
      {bottleneck ? (
        <div className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-[1.2fr_1.2fr_0.9fr_1.4fr]">
          <Fact label="Current bottleneck">
            <Link
              href={`/projects/${project.id}/tasks/${bottleneck.id}`}
              className="font-semibold text-primary hover:underline"
            >
              {workTitle(bottleneck)}
            </Link>
            {otherBlockers > 0 && (
              <span className="block text-xs text-muted-foreground">+{otherBlockers} more</span>
            )}
          </Fact>
          <Fact label="Waiting on">
            <WaitingOn item={bottleneck} />
          </Fact>
          <Fact label="Due">
            <DueDate
              date={bottleneck.dueDate}
              overdue={bottleneck.overdue}
              dueToday={bottleneck.dueDate === today}
            />
          </Fact>
          <Fact label="Client next step">
            <span className="wrap-anywhere">{bottleneck.clientNextStep ?? "Not set"}</span>
          </Fact>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No client work is waiting on anyone.</p>
      )}
    </li>
  );
}

/** The same, for someone limited to task work: the projects they have cards on. */
export function MyBoards({ boards }: { boards: MyBoardDto[] }) {
  return (
    <Section title={`My projects (${boards.length})`}>
      {boards.length === 0 ? (
        <p className="text-muted-foreground">
          You are not on a project yet. You join one when you are given a card.
        </p>
      ) : (
        <ul className="divide-y">
          {boards.map((project) => (
            <li key={project.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <ProjectMark icon={project.icon} color={project.color} />
              <div className="flex min-w-0 grow flex-col">
                <Link
                  href={`/projects/${project.id}`}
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
  );
}

export function MyProjects({ projects, today }: { projects: WorkProjectDto[]; today: string }) {
  return (
    <Section title={`My projects (${projects.length})`} description="Stuck ones first, most urgent at the top.">
      {projects.length === 0 ? (
        <EmptyState icon={FolderOpen} title="No active projects are assigned to you.">
          <Button asChild variant="outline">
            <Link href="/projects">See all projects</Link>
          </Button>
        </EmptyState>
      ) : (
        <ul className="divide-y">
          {projects.map((item) => (
            <Project key={item.project.id} item={item} today={today} />
          ))}
        </ul>
      )}
    </Section>
  );
}
