"use client";

import { Plus } from "lucide-react";

import { ProjectBoard } from "@/components/board/lazy";
import { FormDialog } from "@/components/form-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { Segments } from "@/components/layout/segments";
import type { BoardProjectDto } from "@/lib/board";

import { ProjectForm } from "./project-form";
import { ProjectList } from "./project-list";

/** The projects as a list, or as a board by stage. */
export function ProjectsView({
  board,
  mine,
  initialProjects,
}: {
  board: boolean;
  mine: boolean;
  initialProjects: BoardProjectDto[];
}) {
  const boardHref = (whose: boolean) => `/projects?view=board${whose ? "&whose=mine" : ""}`;
  const listHref = (whose: boolean) => `/projects${whose ? "?view=mine" : ""}`;
  const href = board ? boardHref : listHref;
  return (
    <div data-wide={board || undefined} className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="Projects"
        actions={
          <FormDialog
            title="New project"
            icon={<Plus data-icon="inline-start" aria-hidden="true" />}
            side
          >
            {(close) => <ProjectForm onSaved={close} />}
          </FormDialog>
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
      <h2 className="sr-only">{board ? "Board" : "List"}</h2>
      {board ? (
        <ProjectBoard mine={mine} initialCards={initialProjects} />
      ) : (
        <ProjectList mine={mine} initialProjects={initialProjects} />
      )}
    </div>
  );
}
