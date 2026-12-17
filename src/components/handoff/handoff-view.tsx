"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleDashed } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { FormDialog } from "@/components/form-dialog";
import { FormError, SubmitButton } from "@/components/form-fields";
import { GuardedLink } from "@/components/layout/guarded-link";
import { ProgressRing } from "@/components/layout/progress-ring";
import { Section } from "@/components/layout/section";
import { LeadForm } from "@/components/leads/lead-form";
import { ProjectForm } from "@/components/projects/project-form";
import { ProjectHeading } from "@/components/projects/project-heading";
import { ProblemBadge, ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import type { LeadDto, ProjectDto } from "@/lib/domain";
import type { HandoffFieldKey } from "@/lib/handoff";
import type { HandoffDto, PlanDto } from "@/lib/intake-types";

import { HandoffForm, salesId } from "./handoff-form";
import { CallPrep } from "./call-prep";
import { SpokenPromises } from "./spoken-promises";

const subscribe = () => () => {};
/** False while rendering on the server, true in the browser. */
const useInBrowser = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

/** Brings a question into view and puts the cursor in it. */
function jumpTo(key: HandoffFieldKey) {
  const question = document.getElementById(salesId(key));
  question?.scrollIntoView({ block: "center" });
  question?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
}

export function HandoffView(props: {
  timeZone: string;
  /** Whether this person may clear promises for a voice agent. */
  canClear: boolean;
  initialProject: ProjectDto;
  initialClient: LeadDto;
  initialPlans: PlanDto[];
  initialHandoff: HandoffDto;
}) {
  const { id, clientId } = props.initialProject;
  const queryClient = useQueryClient();
  const inBrowser = useInBrowser();
  const [handoffDirty, setHandoffDirty] = useState(false);
  const project = useQuery({
    queryKey: ["projects", id],
    queryFn: () => api<ProjectDto>(`/projects/${id}`),
    initialData: props.initialProject,
  });
  const client = useQuery({
    queryKey: ["leads", clientId],
    queryFn: () => api<LeadDto>(`/leads/${clientId}`),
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
    meta: { success: "Handoff confirmed" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const { status, confirmedBy, confirmedAt, fields, missing } = handoff.data;
  const confirmed = status === "confirmed";
  const hasPlans = plans.data.some((p) => p.status !== "cancelled");
  const answered = fields.filter((f) => f.value).length;

  /** Where each field is changed: here below, in a dialog, or on another screen. */
  function change({ key, label, value }: HandoffDto["fields"][number]) {
    const verb = value ? "Edit" : "Add";
    const dialog = (title: string, form: (close: () => void) => React.ReactNode) => (
      <FormDialog title={title} trigger="Edit" variant="outline" size="sm" side>
        {form}
      </FormDialog>
    );
    const screen = (path: string, name: string) => (
      <Button asChild variant="outline" size="sm">
        <GuardedLink href={`/projects/${id}/${path}`}>{name}</GuardedLink>
      </Button>
    );
    switch (key) {
      case "clientName":
      case "preferredCommunication":
        return dialog("Edit client", (close) => <LeadForm lead={client.data} onSaved={close} />);
      case "bookTitle":
      case "genre":
        return dialog("Edit project", (close) => (
          <ProjectForm project={project.data} hasPlans={hasPlans} onSaved={close} />
        ));
      case "packagePurchased":
        return screen("plans", "Plans");
      case "coverForm":
        return screen("briefs", "Briefs");
      default:
        return (
          <Button
            variant="outline"
            size="sm"
            aria-label={`${verb} below: ${label}`}
            onClick={() => jumpTo(key)}
          >
            {verb} below
          </Button>
        );
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <ProjectHeading project={project.data} />
      <FormError error={project.error ?? client.error ?? plans.error ?? handoff.error} />

      <Section
        title="Sales handoff"
        actions={
          confirmed ? (
            <ToneBadge tone="done" icon={CircleCheck}>
              Confirmed
            </ToneBadge>
          ) : (
            <ToneBadge tone="idle" icon={CircleDashed}>
              Not confirmed
            </ToneBadge>
          )
        }
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg border bg-background p-4">
          <ProgressRing done={answered} total={fields.length} />
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
            <p className="font-semibold">
              {missing.length === 0
                ? "All 11 fields are answered."
                : `${missing.length} of ${fields.length} fields still missing.`}
            </p>
            <p className="text-sm text-muted-foreground">
              {confirmed && confirmedAt
                ? `Confirmed by ${confirmedBy} on ${formatDateTime(confirmedAt, props.timeZone)}.`
                : missing.length === 0
                  ? "Check them over, then confirm the handoff."
                  : "It can be confirmed once every field is answered."}
            </p>
          </div>
          {!confirmed && (
            <SubmitButton
              type="button"
              pending={confirm.isPending}
              disabled={missing.length > 0 || handoffDirty}
              pendingLabel="Confirming…"
              onClick={() => confirm.mutate()}
            >
              {handoffDirty ? "Save changes below before confirming" : "Confirm handoff"}
            </SubmitButton>
          )}
        </div>
        <FormError error={confirm.error} />
        <ul aria-label="Handoff fields" className="divide-y">
          {fields.map((field) => (
            <li
              key={field.key}
              className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-3 text-sm first:pt-0 last:pb-0"
            >
              {field.value ? (
                <CircleCheck aria-hidden="true" className="size-5 text-done" />
              ) : (
                <CircleDashed aria-hidden="true" className="size-5 text-destructive" />
              )}
              <div className="grid min-w-0 gap-x-4 gap-y-1 md:grid-cols-[15rem_minmax(0,1fr)]">
                <span className="font-semibold">{field.label}</span>
                <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
                  {field.value ?? <ProblemBadge>Missing</ProblemBadge>}
                </span>
              </div>
              {change(field)}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="From front sales">
        {/* Rendered in the browser only, because the call time is shown in its time zone. */}
        {inBrowser ? (
          <HandoffForm handoff={handoff.data} onDirtyChange={setHandoffDirty} />
        ) : (
          <Skeleton className="h-96" />
        )}
      </Section>

      <SpokenPromises handoff={handoff.data} canClear={props.canClear} />

      <CallPrep projectId={handoff.data.projectId} handoffDetails={handoff.data.details} />
    </div>
  );
}
