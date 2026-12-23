"use client";

import { usePathname } from "next/navigation";

import { AskAiButton } from "@/components/ai/ask-ai-drawer";
import { PitchBanner } from "@/components/health/pitch-banner";
import { GuardedLink } from "@/components/layout/guarded-link";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectStateBadge } from "@/components/status";
import type { ProjectDto, TaskProjectDto } from "@/lib/domain";
import { cn } from "@/lib/utils";

import { ProjectMark } from "./project-mark";
import { ProjectMembersDrawer } from "./project-members-drawer";

/** The last ones hold prices, client details and what sales promised, so the team is not given them. */
const TABS = [
  ["Overview", "", true],
  ["Tasks", "/tasks", true],
  ["Files", "/files", true],
  ["Plans", "/plans", false],
  ["Briefs & book", "/briefs", false],
  ["Handoff", "/handoff", false],
] as const;

/** Who the client is comes only with the whole record. */
export type HeadingProject = Pick<TaskProjectDto, "id" | "bookTitle" | "state" | "icon" | "color"> &
  Partial<Pick<ProjectDto, "clientId" | "clientName">>;

/** The screens of one project. */
export function ProjectTabs({ projectId, full }: { projectId: string; full: boolean }) {
  const pathname = usePathname();
  const base = `/projects/${projectId}`;
  return (
    <nav aria-label="Project" className="-mx-1 flex gap-1 overflow-x-auto border-b text-sm">
      {TABS.filter(([, , everyone]) => full || everyone).map(([label, path]) => {
        const href = `${base}${path}`;
        const page = pathname === href;
        // A tab stays marked on the pages under it.
        const within = !page && path !== "" && pathname.startsWith(`${href}/`);
        return (
          <GuardedLink
            key={label}
            href={href}
            aria-current={page ? "page" : within ? "true" : undefined}
            className={cn(
              "-mb-px border-b-2 px-2 pt-1 pb-2.5 whitespace-nowrap",
              page || within
                ? "border-primary font-semibold"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </GuardedLink>
        );
      })}
    </nav>
  );
}

/** Title, client and the tabs shared by a project's screens. */
export function ProjectHeading({
  project,
  actions,
}: {
  project: HeadingProject;
  actions?: React.ReactNode;
}) {
  const client =
    project.clientId && project.clientName ? { id: project.clientId, name: project.clientName } : null;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Projects", href: "/projects" }, { label: project.bookTitle }]}
        title={project.bookTitle}
        mark={<ProjectMark icon={project.icon} color={project.color} />}
        badges={project.state !== "active" && <ProjectStateBadge state={project.state} />}
        description={
          client && (
            <GuardedLink className="hover:underline" href={`/clients/${client.id}`}>
              {client.name}
            </GuardedLink>
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {client && (
              <AskAiButton
                clientId={client.id}
                projectId={project.id}
                clientName={client.name}
                bookTitle={project.bookTitle}
              />
            )}
            <ProjectMembersDrawer projectId={project.id} />
            {actions}
          </div>
        }
      >
        <ProjectTabs projectId={project.id} full={client !== null} />
      </PageHeader>
      {client && <PitchBanner projectId={project.id} clientName={client.name} />}
    </>
  );
}
