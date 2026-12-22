"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleDashed, Send, TriangleAlert, Undo2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { FormDialog } from "@/components/form-dialog";
import { FormError, SubmitButton, TextAreaField } from "@/components/form-fields";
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
import { type HandoffFieldKey, SALES_FORM_STATE_LABELS, SALES_FORM_TYPES, WEEKDAY_NAMES } from "@/lib/handoff";
import { BRIEF_TYPE_LABELS } from "@/lib/intake";
import type { HandoffDto, PlanDto } from "@/lib/intake-types";

import { HandoffForm, salesId } from "./handoff-form";
import { CallPrep } from "./call-prep";
import { SpokenPromises } from "./spoken-promises";
import { UpsellAddenda } from "./upsell-addenda";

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
  /** Whether this person may accept a handoff or send it back: the PM, the AM or an admin. */
  canAccept: boolean;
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
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["projects"] });
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const confirm = useMutation({
    mutationFn: () => api(`/projects/${id}/handoff/confirm`, { method: "POST", body: {} }),
    meta: { success: "Handoff accepted" },
    onSuccess: refresh,
  });
  const submit = useMutation({
    mutationFn: () => api(`/projects/${id}/handoff/submit`, { method: "POST", body: {} }),
    meta: { success: "Handoff sent to the PM" },
    onSuccess: refresh,
  });
  const sendBack = useMutation({
    mutationFn: () => api(`/projects/${id}/handoff/return`, { method: "POST", body: { reason } }),
    meta: { success: "Handoff sent back to sales" },
    onSuccess: async () => {
      setReturning(false);
      setReason("");
      await refresh();
    },
  });
  const { status, confirmedBy, confirmedAt, fields, missing, checks, forms, returnedReason, openItems, submittedBy } =
    handoff.data;
  const confirmed = status === "confirmed";
  const submitted = status === "submitted";
  const planLines = [
    ...new Set(plans.data.filter((p) => p.status !== "cancelled").flatMap((p) => p.inclusions)),
  ];
  const hasPlans = plans.data.some((p) => p.status !== "cancelled");
  const answered = fields.filter((f) => f.value).length;
  // June asks for these on the welcome call, so they show here once she has them.
  const window = handoff.data.details;
  const reach = [
    window?.contactDays?.length ? window.contactDays.map((d) => WEEKDAY_NAMES[d]).join(", ") : null,
    window?.contactHours,
    window?.language,
  ].filter(Boolean);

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
        return dialog("Edit client", (close) => <LeadForm lead={client.data} onSaved={close} />);
      case "bookTitle":
      case "genre":
        return dialog("Edit project", (close) => (
          <ProjectForm project={project.data} hasPlans={hasPlans} onSaved={close} />
        ));
      case "packagePurchased":
        return screen("plans", "Plans");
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
              Accepted
            </ToneBadge>
          ) : submitted ? (
            <ToneBadge tone="idle" icon={Send}>
              With the PM
            </ToneBadge>
          ) : status === "returned" ? (
            <ToneBadge tone="idle" icon={Undo2}>
              Sent back
            </ToneBadge>
          ) : (
            <ToneBadge tone="idle" icon={CircleDashed}>
              Draft
            </ToneBadge>
          )
        }
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg border bg-background p-4">
          <ProgressRing done={answered} total={fields.length} />
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
            <p className="font-semibold">
              {missing.length === 0
                ? `All ${fields.length} fields are answered.`
                : `${missing.length} of ${fields.length} fields still missing.`}
            </p>
            <p className="text-sm text-muted-foreground">
              {confirmed && confirmedAt
                ? confirmedBy
                  ? `Accepted by ${confirmedBy} on ${formatDateTime(confirmedAt, props.timeZone)}.`
                  : `Accepted automatically on ${formatDateTime(confirmedAt, props.timeZone)}: nothing in it needed a decision.`
                : submitted
                  ? `Sent to the PM by ${submittedBy ?? "sales"}.`
                  : missing.length === 0
                    ? "Check it over, then send it to the PM."
                    : "It can be sent once every field is answered."}
            </p>
          </div>
          {!confirmed && !submitted && (
            <SubmitButton
              type="button"
              pending={submit.isPending}
              disabled={missing.length > 0 || handoffDirty}
              pendingLabel="Sending…"
              onClick={() => submit.mutate()}
            >
              {handoffDirty ? "Save changes below before sending" : "Send to the PM"}
            </SubmitButton>
          )}
          {!confirmed && props.canAccept && (
            <div className="flex flex-wrap gap-2">
              <SubmitButton
                type="button"
                pending={confirm.isPending}
                disabled={missing.length > 0 || handoffDirty}
                pendingLabel="Accepting…"
                onClick={() => confirm.mutate()}
              >
                Accept handoff
              </SubmitButton>
              <Button type="button" variant="outline" onClick={() => setReturning((open) => !open)}>
                Send back
              </Button>
            </div>
          )}
        </div>
        {returning && (
          <div className="flex flex-col gap-2 rounded-lg border bg-background p-4">
            <TextAreaField label="What needs fixing" value={reason} onChange={setReason} />
            <div>
              <SubmitButton
                type="button"
                pending={sendBack.isPending}
                disabled={reason.trim().length < 3}
                pendingLabel="Sending…"
                onClick={() => sendBack.mutate()}
              >
                Send back to sales
              </SubmitButton>
            </div>
            <FormError error={sendBack.error} />
          </div>
        )}
        {status === "returned" && returnedReason && (
          <p role="status" className="flex items-start gap-2 rounded-lg border border-theirs/30 bg-theirs-surface p-3 text-sm text-theirs">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>The PM sent it back: {returnedReason}</span>
          </p>
        )}
        {confirmed && openItems.length > 0 && (
          <p className="text-sm text-muted-foreground">Accepted with open items: {openItems.join("; ")}</p>
        )}
        {checks.length > 0 && (
          <ul aria-label="Worth a second look" className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
            {checks.map((check) => (
              <li key={check}>{check}</li>
            ))}
          </ul>
        )}
        <FormError error={submit.error} />
        <FormError error={confirm.error} />
        {reach.length > 0 && (
          <p className="text-sm text-muted-foreground">Best way to reach them, from the welcome call: {reach.join("; ")}.</p>
        )}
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

      <Section title="Brief forms">
        <ul aria-label="Brief forms" className="divide-y text-sm">
          {SALES_FORM_TYPES.map((type) => (
            <li key={type} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <span className="font-semibold">{BRIEF_TYPE_LABELS[type]}</span>
              <span className="text-muted-foreground">
                {forms[type] ? SALES_FORM_STATE_LABELS[forms[type]!] : "Not decided"}
              </span>
            </li>
          ))}
        </ul>
        <Button asChild variant="outline" size="sm" className="self-start">
          <GuardedLink href={`/projects/${id}/briefs`}>Open the briefs</GuardedLink>
        </Button>
      </Section>

      <UpsellAddenda projectId={id} canAccept={props.canAccept} timeZone={props.timeZone} />

      <Section title="From front sales">
        {/* Rendered in the browser only, because dates are shown in the browser's own time. */}
        {inBrowser ? (
          <HandoffForm handoff={handoff.data} planLines={planLines} onDirtyChange={setHandoffDirty} />
        ) : (
          <Skeleton className="h-96" />
        )}
      </Section>

      <details className="rounded-lg border bg-background px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold">For the PM: preparing voice calls</summary>
        <div className="mt-4 flex flex-col gap-6">
          <SpokenPromises handoff={handoff.data} canClear={props.canClear} />
          <CallPrep projectId={handoff.data.projectId} handoffDetails={handoff.data.details} />
        </div>
      </details>
    </div>
  );
}
