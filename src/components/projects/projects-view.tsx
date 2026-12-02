"use client";

import { useQuery } from "@tanstack/react-query";

import { ProjectBoard } from "@/components/board/lazy";
import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { Segments } from "@/components/layout/segments";
import { api } from "@/lib/api";
import type { BoardProjectDto } from "@/lib/board";
import type { ProjectDto } from "@/lib/domain";

import { ProjectForm } from "./project-form";
import { ProjectTable } from "./project-table";

function ProjectList({ mine, initialProjects }: { mine: boolean; initialProjects: ProjectDto[] }) {
  const { data: projects, error } = useQuery({
    queryKey: mine ? ["projects", "mine"] : ["projects"],
    queryFn: () => api<ProjectDto[]>(mine ? "/projects?mine=true" : "/projects"),
    initialData: initialProjects,
  });
  return (
    <>
      <FormError error={error} />
      <ProjectTable projects={projects} />
    </>
  );
}

/** A list of projects, or the board of them. Whichever the page loaded. */
export function ProjectsView({
  mine,
  initialProjects,
  initialBoard,
}: {
  mine: boolean;
  initialProjects?: ProjectDto[];
  initialBoard?: BoardProjectDto[];
}) {
  const board = initialBoard !== undefined;
  const boardHref = (whose: boolean) => `/projects?view=board${whose ? "&whose=mine" : ""}`;
  const listHref = (whose: boolean) => `/projects${whose ? "?view=mine" : ""}`;
  const href = board ? boardHref : listHref;
  return (
    <div data-wide={board || undefined} className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="Projects"
        actions={
          <FormDialog title="New project">{(close) => <ProjectForm onSaved={close} />}</FormDialog>
        }
      />
      <div className="flex flex-wrap gap-3">
        <Segments
          label="Filter projects"
          items={[
            { label: "All projects", href: href(false), selected: !mine },
            { label: "My projects", href: href(true), selected: mine },
          ]}
        />
        <Segments
          label="Layout"
          items={[
            { label: "List", href: listHref(mine), selected: !board },
            { label: "Board", href: boardHref(mine), selected: board },
          ]}
        />
      </div>
      {board ? (
        <ProjectBoard mine={mine} initialCards={initialBoard} />
      ) : (
        <ProjectList mine={mine} initialProjects={initialProjects ?? []} />
      )}
    </div>
  );
}
