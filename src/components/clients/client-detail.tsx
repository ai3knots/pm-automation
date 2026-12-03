"use client";

import { useQuery } from "@tanstack/react-query";
import { BookOpen, Pencil, Plus } from "lucide-react";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ProjectForm } from "@/components/projects/project-form";
import { ProjectRows } from "@/components/projects/project-rows";
import type { ClientConsentDto } from "@/lib/agent";
import { api } from "@/lib/api";
import type { BoardProjectDto } from "@/lib/board";
import type { ClientDto } from "@/lib/domain";

import { ClientForm } from "./client-form";
import { ConsentSection } from "./consent-section";

export function ClientDetail(props: {
  initialClient: ClientDto;
  initialProjects: BoardProjectDto[];
  initialConsent: ClientConsentDto;
  timeZone: string;
}) {
  const { id } = props.initialClient;
  const client = useQuery({
    queryKey: ["clients", id],
    queryFn: () => api<ClientDto>(`/clients/${id}`),
    initialData: props.initialClient,
  });
  const projects = useQuery({
    queryKey: ["projects", "of-client", id],
    queryFn: () => api<BoardProjectDto[]>(`/board/projects?client=${id}`),
    initialData: props.initialProjects,
  });
  const { name, email, phone, preferredChannel, timeZone } = client.data;

  const newProject = (
    <FormDialog
      title="New project for this client"
      icon={<Plus data-icon="inline-start" aria-hidden="true" />}
      side
    >
      {(close) => <ProjectForm client={client.data} onSaved={close} />}
    </FormDialog>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[{ label: "Clients", href: "/clients" }, { label: name }]}
        title={name}
        actions={
          <>
            <FormDialog
              title="Edit client"
              variant="outline"
              icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
            >
              {(close) => <ClientForm client={client.data} onSaved={close} />}
            </FormDialog>
            {newProject}
          </>
        }
      />
      <FormError error={client.error ?? projects.error} />
      <Section title="Contact">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {[
            [
              "Email",
              email ? (
                <a key="e" className="text-primary underline underline-offset-4" href={`mailto:${email}`}>
                  {email}
                </a>
              ) : (
                "Not recorded"
              ),
            ],
            ["Phone", phone ?? "Not recorded"],
            ["Preferred channel", preferredChannel ?? "Not recorded"],
            ["Time zone", timeZone ?? "Not recorded"],
          ].map(([term, value]) => (
            <div key={term as string} className="min-w-0">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Projects" plain>
        {projects.data.length === 0 ? (
          <EmptyState icon={BookOpen} title="No projects for this client yet.">
            <p className="text-sm text-muted-foreground">
              Use New project for this client to add their first book.
            </p>
          </EmptyState>
        ) : (
          <ProjectRows projects={projects.data} />
        )}
      </Section>
      <ConsentSection clientId={id} initialConsent={props.initialConsent} timeZone={props.timeZone} />
    </div>
  );
}
