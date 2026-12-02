"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SelectField, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import {
  type DeliverableDto,
  DELIVERABLE_STATUSES,
  DELIVERABLE_STATUS_LABELS,
  DELIVERABLE_TYPES,
  DELIVERABLE_TYPE_LABELS,
  WAITING_ON,
  WAITING_ON_LABELS,
} from "@/lib/domain";

export function DeliverableForm({
  projectId,
  deliverable,
  onSaved,
}: {
  projectId: string;
  deliverable?: DeliverableDto;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  // Kept from when the form opened, to tell which fields this person changed.
  const [initial] = useState({
    type: deliverable?.type ?? "",
    version: String(deliverable?.version ?? 1),
    status: deliverable?.status ?? "not_started",
    waitingOn: deliverable?.waitingOn ?? "",
    dueDate: deliverable?.dueDate ?? "",
    nextStep: deliverable?.nextStep ?? "",
  });
  const [values, setValues] = useState<Record<keyof typeof initial, string>>(initial);

  const save = useMutation({
    mutationFn: () => {
      const all = { ...values, version: Number(values.version), dueDate: values.dueDate || null };
      // An edit sends only what changed, so it cannot undo a colleague's newer change.
      const body = deliverable
        ? Object.fromEntries(
            Object.entries(all).filter(
              ([key]) => values[key as keyof typeof values] !== initial[key as keyof typeof values],
            ),
          )
        : all;
      return api<DeliverableDto>(
        deliverable ? `/deliverables/${deliverable.id}` : `/projects/${projectId}/deliverables`,
        { method: deliverable ? "PATCH" : "POST", body },
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved();
    },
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
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <SelectField
        label="Type"
        placeholder="Choose a type"
        options={DELIVERABLE_TYPES.map((value) => ({ value, label: DELIVERABLE_TYPE_LABELS[value] }))}
        {...field("type")}
      />
      <TextField label="Version" type="number" min={1} required {...field("version")} />
      <SelectField
        label="Status"
        options={DELIVERABLE_STATUSES.map((value) => ({
          value,
          label: DELIVERABLE_STATUS_LABELS[value],
        }))}
        {...field("status")}
      />
      <SelectField
        label="Waiting on"
        placeholder="Who has the next move?"
        options={WAITING_ON.map((value) => ({ value, label: WAITING_ON_LABELS[value] }))}
        {...field("waitingOn")}
      />
      <TextField label="Due date (blank if not confirmed)" type="date" {...field("dueDate")} />
      <TextField label="Next step (may be told to the client)" {...field("nextStep")} />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : deliverable ? "Save changes" : "Add deliverable"}
      </Button>
    </form>
  );
}
