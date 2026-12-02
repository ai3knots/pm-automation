"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { FormError } from "@/components/form-fields";
import { api } from "@/lib/api";
import type { ProjectDto } from "@/lib/domain";

import { ProjectForm } from "./project-form";

export function ProjectDetail({ initialProject }: { initialProject: ProjectDto }) {
  const { id } = initialProject;
  const { data: project, error } = useQuery({
    queryKey: ["projects", id],
    queryFn: () => api<ProjectDto>(`/projects/${id}`),
    initialData: initialProject,
  });

  return (
    <div className="grid max-w-xl gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{project.bookTitle}</h1>
        <p className="text-muted-foreground">
          <Link className="hover:underline" href={`/clients/${project.clientId}`}>
            {project.clientName}
          </Link>
        </p>
      </div>
      <FormError error={error} />
      <ProjectForm key={id} project={project} />
    </div>
  );
}
