"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { ProjectDto } from "@/lib/domain";

import { ProjectForm } from "./project-form";
import { ProjectTable } from "./project-table";

export function ProjectsView({
  initialProjects,
  mine,
}: {
  initialProjects: ProjectDto[];
  mine: boolean;
}) {
  const { data: projects, error } = useQuery({
    queryKey: mine ? ["projects", "mine"] : ["projects"],
    queryFn: () => api<ProjectDto[]>(mine ? "/projects?mine=true" : "/projects"),
    initialData: initialProjects,
  });

  const filter = (label: string, href: string, selected: boolean) => (
    <Button asChild size="sm" variant={selected ? "default" : "outline"}>
      <Link href={href} aria-current={selected ? "page" : undefined}>
        {label}
      </Link>
    </Button>
  );

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Projects</h1>
        <FormDialog title="New project">{(close) => <ProjectForm onSaved={close} />}</FormDialog>
      </div>
      <nav aria-label="Filter projects" className="flex gap-2">
        {filter("All projects", "/projects", !mine)}
        {filter("My projects", "/projects?view=mine", mine)}
      </nav>
      <FormError error={error} />
      <ProjectTable projects={projects} />
    </div>
  );
}
