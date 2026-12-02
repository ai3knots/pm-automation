"use client";

import { useQuery } from "@tanstack/react-query";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { api } from "@/lib/api";
import type { ProjectDto } from "@/lib/domain";

import { ProjectForm } from "./project-form";
import { ProjectTable } from "./project-table";

export function ProjectsView({ initialProjects }: { initialProjects: ProjectDto[] }) {
  const { data: projects, error } = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<ProjectDto[]>("/projects"),
    initialData: initialProjects,
  });

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Projects</h1>
        <FormDialog title="New project">{(close) => <ProjectForm onSaved={close} />}</FormDialog>
      </div>
      <FormError error={error} />
      <ProjectTable projects={projects} />
    </div>
  );
}
