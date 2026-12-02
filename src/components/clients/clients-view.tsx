"use client";

import { useQuery } from "@tanstack/react-query";
import { Plus, SearchX, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { FormDialog } from "@/components/form-dialog";
import { FormError, TextField } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import type { ClientDto, ProjectDto } from "@/lib/domain";

import { ClientForm } from "./client-form";

export function ClientsView({
  initialClients,
  initialProjects,
}: {
  initialClients: ClientDto[];
  initialProjects: ProjectDto[];
}) {
  const clients = useQuery({
    queryKey: ["clients"],
    queryFn: () => api<ClientDto[]>("/clients"),
    initialData: initialClients,
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<ProjectDto[]>("/projects"),
    initialData: initialProjects,
  });
  const q = useSearchParams().get("q") ?? "";

  const counts = new Map<string, number>();
  for (const { clientId } of projects.data) counts.set(clientId, (counts.get(clientId) ?? 0) + 1);
  const wanted = q.trim().toLowerCase();
  const shown = clients.data.filter(
    (c) => !wanted || `${c.name} ${c.email ?? ""} ${c.phone ?? ""}`.toLowerCase().includes(wanted),
  );

  const add = (
    <FormDialog title="New client" icon={<Plus data-icon="inline-start" aria-hidden="true" />}>
      {(close) => <ClientForm onSaved={close} />}
    </FormDialog>
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Clients" actions={add} />
      <FormError error={clients.error ?? projects.error} />
      {clients.data.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No clients yet."
          description="A client is needed before their book can be added as a project."
        />
      ) : (
        <>
          <TextField
            label="Search clients"
            type="search"
            placeholder="Name, email or phone…"
            className="max-w-md"
            value={q}
            onChange={(value) => setAddress({ q: value })}
          />
          <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
            {shown.length} of {clients.data.length} client{clients.data.length === 1 ? "" : "s"}
          </p>
          {shown.length === 0 ? (
            <EmptyState icon={SearchX} title="No client matches that search.">
              <Button variant="outline" onClick={() => setAddress({ q: "" })}>
                Clear search
              </Button>
            </EmptyState>
          ) : (
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {shown.map((client) => {
                const count = counts.get(client.id) ?? 0;
                return (
                  <li
                    key={client.id}
                    className="grid gap-x-6 gap-y-1 p-4 text-sm md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.7fr)_auto]"
                  >
                    <Link
                      href={`/clients/${client.id}`}
                      className="justify-self-start font-heading text-base font-semibold wrap-anywhere hover:underline"
                    >
                      {client.name}
                    </Link>
                    <span className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                      <span className="break-all">{client.email ?? "No email"}</span>
                      {client.phone && <span>{client.phone}</span>}
                      {client.preferredChannel && <span>Prefers {client.preferredChannel}</span>}
                    </span>
                    <span className="text-muted-foreground tabular-nums md:text-right">
                      {count === 0 ? "No projects" : `${count} project${count === 1 ? "" : "s"}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
