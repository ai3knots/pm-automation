"use client";

import { useQuery } from "@tanstack/react-query";
import { Plus, SearchX, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { FormDialog } from "@/components/form-dialog";
import { FormError, TextField, ToggleField } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import type { LeadDto, ProjectDto } from "@/lib/domain";
import { LEAD_STATUS_LABELS, LEAD_STATUSES } from "@/lib/leads";

import { LeadStatusBadge } from "./lead-badge";
import { LeadForm, type OwnerChoice } from "./lead-form";

export function LeadsView({
  initialLeads,
  initialProjects,
  owners,
  accounts,
}: {
  initialLeads: LeadDto[];
  /** Only account management is told about projects. */
  initialProjects: ProjectDto[] | null;
  owners: OwnerChoice[];
  accounts: boolean;
}) {
  const leads = useQuery({
    queryKey: ["leads"],
    queryFn: () => api<LeadDto[]>("/leads"),
    initialData: initialLeads,
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<ProjectDto[]>("/projects"),
    initialData: initialProjects ?? [],
    enabled: initialProjects !== null,
  });
  const search = useSearchParams();
  const q = search.get("q") ?? "";
  const status = LEAD_STATUSES.find((value) => value === search.get("status")) ?? "all";

  const counts = new Map<string, number>();
  for (const { clientId } of projects.data) counts.set(clientId, (counts.get(clientId) ?? 0) + 1);
  const wanted = q.trim().toLowerCase();
  const shown = leads.data.filter(
    (lead) =>
      (status === "all" || lead.status === status) &&
      (!wanted ||
        `${lead.name} ${lead.email ?? ""} ${lead.phone ?? ""} ${lead.ownerName ?? ""}`
          .toLowerCase()
          .includes(wanted)),
  );

  const add = (
    <FormDialog title="New lead" icon={<Plus data-icon="inline-start" aria-hidden="true" />}>
      {(close) => <LeadForm owners={owners} accounts={accounts} onSaved={close} />}
    </FormDialog>
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Leads"
        description="A lead marked closed (paid) is a client, and can have projects."
        actions={add}
      />
      <FormError error={leads.error ?? projects.error} />
      {leads.data.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No leads yet."
          description="Add the people the company is talking to. Mark each one closed once they have paid."
        />
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-4">
            <TextField
              label="Search leads"
              type="search"
              placeholder="Name, email, phone or owner…"
              className="max-w-md"
              value={q}
              onChange={(value) => setAddress({ q: value })}
            />
            <div className="w-auto">
              <ToggleField
                label="Show"
                options={[
                  { value: "all", label: "All" },
                  ...LEAD_STATUSES.map((value) => ({ value, label: LEAD_STATUS_LABELS[value] })),
                ]}
                value={status}
                onChange={(value) => setAddress({ status: value === "all" ? "" : value })}
              />
            </div>
          </div>
          <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
            {shown.length} of {leads.data.length} lead{leads.data.length === 1 ? "" : "s"}
          </p>
          {shown.length === 0 ? (
            <EmptyState icon={SearchX} title="No lead matches those filters.">
              <Button variant="outline" onClick={() => setAddress({ q: "", status: "" })}>
                Clear filters
              </Button>
            </EmptyState>
          ) : (
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {shown.map((lead) => {
                const count = counts.get(lead.id) ?? 0;
                return (
                  <li
                    key={lead.id}
                    className="grid gap-x-6 gap-y-2 p-4 text-sm md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_minmax(0,1fr)]"
                  >
                    <div className="flex min-w-0 flex-col items-start gap-1.5">
                      <Link
                        href={`/leads/${lead.id}`}
                        className="font-heading text-base font-semibold wrap-anywhere hover:underline"
                      >
                        {lead.name}
                      </Link>
                      <LeadStatusBadge status={lead.status} />
                    </div>
                    <span className="flex min-w-0 flex-wrap content-start gap-x-4 gap-y-1 text-muted-foreground">
                      <span className="break-all">{lead.email ?? "No email"}</span>
                      {lead.phone && <span>{lead.phone}</span>}
                      {lead.preferredChannel && <span>Prefers {lead.preferredChannel}</span>}
                    </span>
                    <span className="flex flex-col gap-1 text-muted-foreground md:text-right">
                      <span className="wrap-anywhere">{lead.ownerName ?? "No owner"}</span>
                      {initialProjects !== null && (
                        <span className="tabular-nums">
                          {count === 0 ? "No projects" : `${count} project${count === 1 ? "" : "s"}`}
                        </span>
                      )}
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
