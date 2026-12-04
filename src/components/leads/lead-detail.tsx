"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, CircleCheck, Pencil, Plus, RotateCcw } from "lucide-react";

import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ProjectForm } from "@/components/projects/project-form";
import { ProjectRows } from "@/components/projects/project-rows";
import type { ClientConsentDto } from "@/lib/agent";
import { api } from "@/lib/api";
import type { BoardProjectDto } from "@/lib/board";
import { formatDateTime } from "@/lib/dates";
import type { LeadDto, LeadEventDto } from "@/lib/domain";
import { canEditLead } from "@/lib/leads";
import { isAdmin, managesAccounts, type StaffRole } from "@/lib/roles";

import { ConsentSection } from "./consent-section";
import { LeadStatusBadge } from "./lead-badge";
import { LeadForm, type OwnerChoice } from "./lead-form";

/** What account management also sees about a lead. */
export type LeadAccount = { projects: BoardProjectDto[]; consent: ClientConsentDto };

function Projects({ lead, initial }: { lead: LeadDto; initial: BoardProjectDto[] }) {
  const projects = useQuery({
    queryKey: ["projects", "of-client", lead.id],
    queryFn: () => api<BoardProjectDto[]>(`/board/projects?client=${lead.id}`),
    initialData: initial,
  });
  return (
    <Section title="Projects" plain>
      <FormError error={projects.error} />
      {projects.data.length === 0 ? (
        <EmptyState icon={BookOpen} title="No projects yet.">
          <p className="text-sm text-muted-foreground">
            {lead.status === "closed"
              ? "Use New project to add their first book."
              : "A project can be added once the lead is marked closed (paid)."}
          </p>
        </EmptyState>
      ) : (
        <ProjectRows projects={projects.data} />
      )}
    </Section>
  );
}

export function LeadDetail({
  role,
  initialLead,
  initialHistory,
  owners,
  account,
  timeZone,
}: {
  role: StaffRole;
  initialLead: LeadDto;
  initialHistory: LeadEventDto[];
  owners: OwnerChoice[];
  account: LeadAccount | null;
  timeZone: string;
}) {
  const queryClient = useQueryClient();
  const { id } = initialLead;
  const lead = useQuery({
    queryKey: ["leads", id],
    queryFn: () => api<LeadDto>(`/leads/${id}`),
    initialData: initialLead,
  });
  const history = useQuery({
    queryKey: ["leads", id, "history"],
    queryFn: () => api<LeadEventDto[]>(`/leads/${id}/history`),
    initialData: initialHistory,
  });
  const move = useMutation({
    mutationFn: (to: "close" | "reopen") => api(`/leads/${id}/${to}`, { method: "POST", body: {} }),
    meta: { success: "Lead saved" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["leads"] }),
  });
  const { name, email, phone, preferredChannel, timeZone: theirZone, notes } = lead.data;
  const { status, ownerName, closedAt, closedByName } = lead.data;
  const accounts = managesAccounts(role);
  const closed = status === "closed";

  const closing = closedAt
    ? `${closedByName ?? "Not recorded"}, ${formatDateTime(closedAt, timeZone)}`
    : "Already a client when leads were added";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[{ label: "Leads", href: "/leads" }, { label: name }]}
        title={name}
        badges={<LeadStatusBadge status={status} />}
        actions={
          <>
            {canEditLead(role, status) && (
              <FormDialog
                title="Edit lead"
                variant="outline"
                icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
              >
                {(close) => (
                  <LeadForm lead={lead.data} owners={owners} accounts={accounts} onSaved={close} />
                )}
              </FormDialog>
            )}
            {!closed && (
              <ConfirmButton
                title={`Mark ${name} closed (paid)?`}
                description={
                  accounts
                    ? "This records that they have paid, with your name and the time. Projects can then be added for them. Only an admin can reopen it."
                    : "This records that they have paid, with your name and the time. Account management takes over from here, and only an admin can reopen it."
                }
                confirm="Mark closed (paid)"
                onConfirm={() => move.mutate("close")}
                disabled={move.isPending}
              >
                <CircleCheck data-icon="inline-start" aria-hidden="true" />
                Mark closed (paid)
              </ConfirmButton>
            )}
            {closed && isAdmin(role) && (
              <ConfirmButton
                title={`Reopen ${name}?`}
                description="Their projects stay as they are. No new project can be added until the lead is closed again."
                confirm="Reopen lead"
                onConfirm={() => move.mutate("reopen")}
                disabled={move.isPending}
                variant="ghost"
              >
                <RotateCcw data-icon="inline-start" aria-hidden="true" />
                Reopen
              </ConfirmButton>
            )}
            {closed && accounts && (
              <FormDialog
                title="New project for this client"
                trigger="New project"
                icon={<Plus data-icon="inline-start" aria-hidden="true" />}
                side
              >
                {(close) => <ProjectForm client={lead.data} onSaved={close} />}
              </FormDialog>
            )}
          </>
        }
      />
      <FormError error={lead.error ?? history.error ?? move.error} />
      <Section title="Contact">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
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
            ["Time zone", theirZone ?? "Not recorded"],
            ["Lead owner", ownerName ?? "No owner"],
            ...(closed ? [["Closed (paid)", closing]] : []),
          ].map(([term, value]) => (
            <div key={term as string} className="min-w-0">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Notes">
        {notes ? (
          <p className="text-sm wrap-anywhere whitespace-pre-wrap">{notes}</p>
        ) : (
          <p className="text-sm text-muted-foreground">No notes.</p>
        )}
      </Section>
      {account && (
        <>
          <Projects lead={lead.data} initial={account.projects} />
          <ConsentSection clientId={id} initialConsent={account.consent} timeZone={timeZone} />
        </>
      )}
      <Section title="History" description={`Times are shown in ${timeZone}.`}>
        {history.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has been recorded yet.</p>
        ) : (
          <ol className="divide-y text-sm">
            {history.data.map((entry) => (
              <li key={entry.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
                <span className="text-xs text-muted-foreground">
                  {entry.who}, <span className="tabular-nums">{formatDateTime(entry.at, timeZone)}</span>
                </span>
                <span className="wrap-anywhere">{entry.summary}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}
