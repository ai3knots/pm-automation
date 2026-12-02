"use client";

import { useQuery } from "@tanstack/react-query";

import { FormError } from "@/components/form-fields";
import { ProjectTable } from "@/components/projects/project-table";
import { api } from "@/lib/api";
import type { ClientDto, ProjectDto } from "@/lib/domain";

import { ClientForm } from "./client-form";

export function ClientDetail(props: { initialClient: ClientDto; initialProjects: ProjectDto[] }) {
  const { id } = props.initialClient;
  const client = useQuery({
    queryKey: ["clients", id],
    queryFn: () => api<ClientDto>(`/clients/${id}`),
    initialData: props.initialClient,
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<ProjectDto[]>("/projects"),
    select: (all) => all.filter((project) => project.clientId === id),
  });

  return (
    <div className="grid gap-8">
      <div className="grid max-w-xl gap-4">
        <h1 className="text-2xl font-semibold">{client.data.name}</h1>
        <FormError error={client.error} />
        <ClientForm key={id} client={client.data} />
      </div>
      <div className="grid gap-3">
        <h2 className="text-lg font-semibold">Projects</h2>
        <FormError error={projects.error} />
        <ProjectTable projects={projects.data ?? props.initialProjects} />
      </div>
    </div>
  );
}
