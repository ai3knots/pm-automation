"use client";

import { usePathname } from "next/navigation";

import { AskAiButton } from "@/components/ai/ask-ai-drawer";
import { PitchBanner } from "@/components/health/pitch-banner";
import { GuardedLink } from "@/components/layout/guarded-link";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectStateBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import type { ProjectDto } from "@/lib/domain";
import { cn } from "@/lib/utils";

import { ProjectMark } from "./project-mark";
import { ProjectMembersDrawer } from "./project-members-drawer";

const TABS = [
  ["Overview", ""],
  ["Tasks", "/tasks"],
  ["Files", "/files"],
  ["Plans", "/plans"],
  ["Briefs & book", "/briefs"],
  ["Handoff", "/handoff"],
] as const;

/** The screens of one project. */
export function ProjectTabs({ projectId }: { projectId: string }) {
  const pathname = usePathname();
  const base = `/projects/${projectId}`;
  return (
    <nav aria-label="Project" className="-mx-1 flex gap-1 overflow-x-auto border-b text-sm">
      {TABS.map(([label, path]) => {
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
  project: Pick<
    ProjectDto,
    "id" | "bookTitle" | "clientId" | "clientName" | "state" | "icon" | "color"
  >;
  actions?: React.ReactNode;
}) {
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Projects", href: "/projects" }, { label: project.bookTitle }]}
        title={project.bookTitle}
        mark={<ProjectMark icon={project.icon} color={project.color} />}
        badges={project.state !== "active" && <ProjectStateBadge state={project.state} />}
        description={
          <GuardedLink className="hover:underline" href={`/leads/${project.clientId}`}>
            {project.clientName}
          </GuardedLink>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <GuardedLink href={`/clients/${project.clientId}/audit`}>Client Audit</GuardedLink>
            </Button>
            <AskAiButton
              clientId={project.clientId}
              projectId={project.id}
              clientName={project.clientName}
              bookTitle={project.bookTitle}
            />
            <ProjectMembersDrawer projectId={project.id} />
            {actions}
          </div>
        }
      >
        <ProjectTabs projectId={project.id} />
      </PageHeader>
      <PitchBanner projectId={project.id} clientName={project.clientName} />
    </>
  );
}
