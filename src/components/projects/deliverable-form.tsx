"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive } from "lucide-react";
import { useState } from "react";

import { ConfirmButton } from "@/components/form-dialog";
import { FormError, SelectField, SubmitButton, TextAreaField, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  DELIVERABLE_STATUSES,
  DELIVERABLE_STATUS_LABELS,
  DELIVERABLE_TYPES,
  DELIVERABLE_TYPE_LABELS,
  deliverableTitle,
  HAND_SET_STATUSES,
  type StaffDeliverableDto,
  type StaffDto,
  WAITING_ON,
  WAITING_ON_LABELS,
} from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import type { PlanDto } from "@/lib/intake-types";

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <FieldSet className="gap-4">
      <FieldLegend className="font-heading font-semibold">{title}</FieldLegend>
      {children}
    </FieldSet>
  );
}

export function DeliverableForm({
  projectId,
  deliverable,
  onSaved,
}: {
  projectId: string;
  deliverable?: StaffDeliverableDto;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const staff = useQuery({ queryKey: ["staff"], queryFn: () => api<StaffDto[]>("/staff") });
  const plans = useQuery({
    queryKey: ["projects", projectId, "plans"],
    queryFn: () => api<PlanDto[]>(`/projects/${projectId}/plans`),
  });
  // Kept from when the form opened, to tell which fields this person changed.
  const [initial] = useState({
    type: deliverable?.type ?? "",
    name: deliverable?.name ?? "",
    version: String(deliverable?.version ?? 1),
    status: deliverable?.status ?? "not_started",
    waitingOn: deliverable?.waitingOn ?? "",
    ownerId: deliverable?.ownerId ?? "",
    waitingSince: deliverable?.waitingSince ?? "",
    dueDate: deliverable?.dueDate ?? "",
    clientNextStep: deliverable?.clientNextStep ?? "",
    internalNextStep: deliverable?.internalNextStep ?? "",
    planId: deliverable?.planId ?? "",
  });
  const [values, setValues] = useState<Record<keyof typeof initial, string>>(initial);

  // Once it is with the client, review and the client's decision move it, not this form.
  const withClientOrDone =
    deliverable?.status === "with_client" || deliverable?.status === "approved";
  const statusFollows =
    withClientOrDone ||
    ["sent", "client_approved", "client_changes"].includes(deliverable?.review ?? "");
  const statuses = DELIVERABLE_STATUSES.filter(
    (status) =>
      status === deliverable?.status || (HAND_SET_STATUSES as readonly string[]).includes(status),
  );

  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
    onSaved();
  };

  const save = useMutation({
    mutationFn: () => {
      const { version, ownerId, planId, waitingSince, dueDate, ...rest } = deliverable
        ? changedFields(values, initial)
        : values;
      // Fields left out of an edit stay undefined, and so are not sent.
      const body = {
        ...rest,
        planId: planId === undefined ? undefined : planId || null,
        version: version === undefined ? undefined : Number(version),
        ownerId: ownerId === undefined ? undefined : ownerId || null,
        waitingSince: waitingSince === undefined ? undefined : waitingSince || undefined,
        dueDate: dueDate === undefined ? undefined : dueDate || null,
      };
      return api(
        deliverable ? `/deliverables/${deliverable.id}` : `/projects/${projectId}/deliverables`,
        { method: deliverable ? "PATCH" : "POST", body },
      );
    },
    meta: { success: deliverable ? "Deliverable saved" : "Deliverable added" },
    onSuccess: done,
  });

  const archive = useMutation({
    mutationFn: () =>
      api(`/deliverables/${deliverable!.id}/archive`, {
        method: "PATCH",
        body: { archived: true },
      }),
    meta: { success: "Deliverable archived" },
    onSuccess: done,
  });

  const field = (name: keyof typeof values) => ({
    value: values[name],
    onChange: (value: string) => {
      save.reset();
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup>
        <SensitiveWarning />

        <Part title="What it is">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Type"
              placeholder="Choose a type"
              options={DELIVERABLE_TYPES.map((value) => ({
                value,
                label: DELIVERABLE_TYPE_LABELS[value],
              }))}
              {...field("type")}
            />
            {/* After the first, a version is added from the deliverable's own page. */}
            {!deliverable && (
              <TextField label="Starting version" type="number" min={1} required {...field("version")} />
            )}
          </div>
          <TextField
            label={`Name (may be told to the client)${values.type === "other" ? ", required" : ", optional"}`}
            placeholder="Chapter illustrations…"
            maxLength={200}
            required={values.type === "other"}
            {...field("name")}
          />
          {/* Only needed where there is more than one purchase to choose between. */}
          {plans.data && plans.data.some((p) => p.status !== "cancelled") && (
            <SelectField
              label="Covered by purchase (sets the revision allowance)"
              noneLabel="Work it out from the project"
              options={plans.data
                .filter((p) => p.status !== "cancelled" || p.id === deliverable?.planId)
                .map((p) => ({ value: p.id, label: p.name }))}
              {...field("planId")}
            />
          )}
        </Part>

        <Part title="Where it stands">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {!statusFollows && (
              <SelectField
                label="Status"
                options={statuses.map((value) => ({ value, label: DELIVERABLE_STATUS_LABELS[value] }))}
                {...field("status")}
              />
            )}
            {!withClientOrDone && (
              <SelectField
                label="Waiting on"
                placeholder="Who has the next move?"
                options={WAITING_ON.map((value) => ({ value, label: WAITING_ON_LABELS[value] }))}
                {...field("waitingOn")}
              />
            )}
            <TextField
              label="Due date"
              type="date"
              hint="Blank means not confirmed."
              {...field("dueDate")}
            />
            <TextField
              label="Waiting since"
              type="date"
              hint="Set to today when “Waiting on” changes, unless you enter another date."
              {...field("waitingSince")}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {statusFollows
              ? "Status follows the client’s decision, recorded on the deliverable’s page."
              : "Review, sending and the client’s decision are recorded on the deliverable’s page."}
          </p>
          {/* Shown once names are loaded, so the owner is never shown as blank. */}
          {staff.data ? (
            <SelectField
              label="Follow-up owner on our side"
              noneLabel="The project's PM"
              options={staff.data
                .filter((s) => s.isActive || s.id === deliverable?.ownerId)
                .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))}
              {...field("ownerId")}
            />
          ) : (
            !staff.error && <Skeleton className="h-14" />
          )}
        </Part>

        <Part title="Next steps">
          <TextField label="Client next step (may be told to the client)" {...field("clientNextStep")} />
          <TextAreaField
            label="Internal next step (staff only)"
            maxLength={2000}
            {...field("internalNextStep")}
          />
        </Part>

        <FormError error={save.error ?? archive.error ?? staff.error} />
        <SubmitButton pending={save.isPending}>
          {deliverable ? "Save changes" : "Add deliverable"}
        </SubmitButton>

        {deliverable && (
          <>
            <Separator />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">Added by mistake?</p>
              <ConfirmButton
                variant="ghost"
                disabled={archive.isPending}
                title={`Archive ${deliverableTitle(deliverable)}?`}
                description="It leaves the lists and stops counting as waiting. Its history is kept, and you can restore it."
                confirm="Archive"
                onConfirm={() => archive.mutate()}
              >
                <Archive data-icon="inline-start" aria-hidden="true" />
                Archive (added by mistake)
              </ConfirmButton>
            </div>
          </>
        )}
      </FieldGroup>
    </form>
  );
}
