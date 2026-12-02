"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SelectField, SubmitButton, TextField } from "@/components/form-fields";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import { changedFields } from "@/lib/forms";
import { BRIEF_STATUSES, BRIEF_STATUS_LABELS, type BriefStatus, type BriefType } from "@/lib/intake";
import type { BriefDto } from "@/lib/intake-types";

export function BriefStatusForm({
  projectId,
  type,
  brief,
  suggest,
  onSaved,
}: {
  projectId: string;
  type: BriefType;
  brief?: BriefDto;
  /** The status this form was opened to record, chosen already. */
  suggest?: BriefStatus;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [initial] = useState({
    status: brief?.status ?? "not_sent",
    sentOn: brief?.sentOn ?? "",
    submittedOn: brief?.submittedOn ?? "",
  });
  const [values, setValues] = useState<Record<keyof typeof initial, string>>(() => ({
    ...initial,
    status: suggest ?? initial.status,
  }));

  const save = useMutation({
    mutationFn: () => {
      const { status, sentOn, submittedOn } = changedFields(values, initial);
      return api(`/projects/${projectId}/briefs/${type}`, {
        method: "PATCH",
        // A date left alone is not sent, so the server can fill in today's.
        body: {
          status,
          sentOn: sentOn === undefined ? undefined : sentOn || null,
          submittedOn: submittedOn === undefined ? undefined : submittedOn || null,
        },
      });
    },
    meta: { success: "Brief status saved" },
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
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <SelectField
          label="Brief status"
          options={BRIEF_STATUSES.map((value) => ({ value, label: BRIEF_STATUS_LABELS[value] }))}
          {...field("status")}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Sent on" type="date" {...field("sentOn")} />
          <TextField label="Submitted on" type="date" {...field("submittedOn")} />
        </div>
        <p className="text-sm text-muted-foreground">
          Left blank, the date is filled in with today when you move the brief to Sent or Submitted.
        </p>
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Save status</SubmitButton>
      </FieldGroup>
    </form>
  );
}
