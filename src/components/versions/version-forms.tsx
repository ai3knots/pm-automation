"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SubmitButton, TextAreaField, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { VersionDto } from "@/lib/domain";
import { changedFields } from "@/lib/forms";

function useSave(send: () => Promise<unknown>, success: string, onSaved: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    meta: { success },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved();
    },
  });
}

export function NewVersionForm({
  deliverableId,
  number,
  keep,
  onSaved,
}: {
  deliverableId: string;
  number: number;
  /** After an internal return the client has seen nothing, so their dates still stand. */
  keep?: { dueDate: string | null; clientNextStep: string | null };
  onSaved: () => void;
}) {
  const [values, setValues] = useState({
    note: "",
    fileUrl: "",
    dueDate: keep?.dueDate ?? "",
    clientNextStep: keep?.clientNextStep ?? "",
    internalNextStep: "",
  });
  const save = useSave(
    () =>
      api(`/deliverables/${deliverableId}/versions`, {
        method: "POST",
        body: { ...values, dueDate: values.dueDate || null },
      }),
    `Version ${number} started`,
    onSaved,
  );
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
        <p className="text-sm text-muted-foreground">
          Version {number} starts as in progress with the team. The current due date and next steps
          are replaced by what you enter here, and stay on the timeline.
        </p>
        <TextAreaField label="What is changing (staff only)" maxLength={2000} {...field("note")} />
        <TextField label="File link (optional)" type="url" placeholder="https://…" {...field("fileUrl")} />
        <TextField label="Due date (blank if not confirmed)" type="date" {...field("dueDate")} />
        <TextField label="Client next step (may be told to the client)" {...field("clientNextStep")} />
        <TextAreaField
          label="New description (staff only, blank keeps the current one)"
          maxLength={2000}
          {...field("internalNextStep")}
        />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Start version {number}</SubmitButton>
      </FieldGroup>
    </form>
  );
}

export function EditVersionForm({ version, onSaved }: { version: VersionDto; onSaved: () => void }) {
  const [initial] = useState({ note: version.note ?? "", fileUrl: version.fileUrl ?? "" });
  const [values, setValues] = useState(initial);
  const save = useSave(
    () => api(`/versions/${version.id}`, { method: "PATCH", body: changedFields(values, initial) }),
    "Version saved",
    onSaved,
  );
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
        <TextAreaField label="Version note (staff only)" maxLength={2000} {...field("note")} />
        <TextField label="File link" type="url" placeholder="https://…" {...field("fileUrl")} />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Save version</SubmitButton>
      </FieldGroup>
    </form>
  );
}
