"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useSyncExternalStore } from "react";

import { ClientForm } from "@/components/clients/client-form";
import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ProjectForm } from "@/components/projects/project-form";
import { ProjectHeading } from "@/components/projects/project-heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import type { ClientDto, ProjectDto } from "@/lib/domain";
import type { HandoffFieldKey } from "@/lib/handoff";
import type { HandoffDto, PlanDto } from "@/lib/intake-types";

import { HandoffForm } from "./handoff-form";

const subscribe = () => () => {};
/** False while rendering on the server, true in the browser. */
const useInBrowser = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

export function HandoffView(props: {
  timeZone: string;
  initialProject: ProjectDto;
  initialClient: ClientDto;
  initialPlans: PlanDto[];
  initialHandoff: HandoffDto;
}) {
  const { id, clientId } = props.initialProject;
  const queryClient = useQueryClient();
  const inBrowser = useInBrowser();
  const project = useQuery({
    queryKey: ["projects", id],
    queryFn: () => api<ProjectDto>(`/projects/${id}`),
    initialData: props.initialProject,
  });
  const client = useQuery({
    queryKey: ["clients", clientId],
    queryFn: () => api<ClientDto>(`/clients/${clientId}`),
    initialData: props.initialClient,
  });
  const plans = useQuery({
    queryKey: ["projects", id, "plans"],
    queryFn: () => api<PlanDto[]>(`/projects/${id}/plans`),
    initialData: props.initialPlans,
  });
  const handoff = useQuery({
    queryKey: ["projects", id, "handoff"],
    queryFn: () => api<HandoffDto>(`/projects/${id}/handoff`),
    initialData: props.initialHandoff,
  });
  const confirm = useMutation({
    mutationFn: () => api(`/projects/${id}/handoff/confirm`, { method: "POST", body: {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const { status, confirmedBy, confirmedAt, fields, missing } = handoff.data;
  const hasPlans = plans.data.some((p) => p.status !== "cancelled");

  const editProject = (
    <FormDialog title="Edit project" trigger="Edit" variant="outline" size="sm">
      {(close) => <ProjectForm project={project.data} hasPlans={hasPlans} onSaved={close} />}
    </FormDialog>
  );
  const editClient = (
    <FormDialog title="Edit client" trigger="Edit" variant="outline" size="sm">
      {(close) => <ClientForm client={client.data} onSaved={close} />}
    </FormDialog>
  );
  const goTo = (path: string, label: string) => (
    <Button asChild variant="outline" size="sm">
      <Link href={`/projects/${id}/${path}`}>{label}</Link>
    </Button>
  );
  const below = <span className="text-xs text-muted-foreground">In the form below</span>;
  const fix: Record<HandoffFieldKey, React.ReactNode> = {
    clientName: editClient,
    bookTitle: editProject,
    genre: editProject,
    packagePurchased: goTo("plans", "Plans"),
    manuscriptStatus: below,
    coverForm: goTo("briefs", "Briefs"),
    clientExpectations: below,
    promisesMade: below,
    preferredCommunication: editClient,
    welcomeCallTime: below,
    futureRequirements: below,
  };

  return (
    <div className="grid gap-8">
      <ProjectHeading project={project.data} />
      <FormError error={project.error ?? client.error ?? plans.error ?? handoff.error} />

      <section aria-labelledby="checklist-heading" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-1">
            <h2 id="checklist-heading" className="flex items-center gap-2 text-lg font-semibold">
              Sales handoff
              <Badge variant={status === "confirmed" ? "default" : "secondary"}>
                {status === "confirmed" ? "Confirmed" : "Not confirmed"}
              </Badge>
            </h2>
            <p className="text-sm text-muted-foreground">
              {status === "confirmed" && confirmedAt
                ? `Confirmed by ${confirmedBy} on ${formatDateTime(confirmedAt, props.timeZone)}.`
                : missing.length === 0
                  ? "All eleven fields are answered."
                  : `${missing.length} of ${fields.length} fields still missing.`}
            </p>
          </div>
          {status !== "confirmed" && (
            <Button
              disabled={missing.length > 0 || confirm.isPending}
              onClick={() => confirm.mutate()}
            >
              Confirm handoff
            </Button>
          )}
        </div>
        <FormError error={confirm.error} />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Field</TableHead>
              <TableHead>Answer</TableHead>
              <TableHead>
                <span className="sr-only">Where to change it</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {fields.map((field) => (
              <TableRow key={field.key}>
                <TableCell className="font-medium">{field.label}</TableCell>
                <TableCell className="whitespace-normal">
                  {field.value ?? <Badge variant="destructive">Missing</Badge>}
                </TableCell>
                <TableCell className="text-right">{fix[field.key]}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <section aria-labelledby="sales-heading" className="grid gap-3">
        <h2 id="sales-heading" className="text-lg font-semibold">
          From front sales
        </h2>
        {/* Rendered in the browser only, because the call time is shown in its time zone. */}
        {inBrowser && <HandoffForm handoff={handoff.data} />}
      </section>
    </div>
  );
}
