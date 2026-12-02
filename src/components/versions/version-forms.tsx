"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, TextAreaField, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { VersionDto } from "@/lib/domain";
import { changedFields } from "@/lib/forms";

function useSave(send: () => Promise<unknown>, onSaved: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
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
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <p className="text-sm text-muted-foreground">
        Version {number} starts as in progress with the team. The current due date and next steps
        are replaced by what you enter here, and stay on the timeline.
      </p>
      <TextAreaField label="What is changing (staff only)" maxLength={2000} {...field("note")} />
      <TextField label="File link (optional)" type="url" {...field("fileUrl")} />
      <TextField label="Due date (blank if not confirmed)" type="date" {...field("dueDate")} />
      <TextField label="Client next step (may be told to the client)" {...field("clientNextStep")} />
      <TextAreaField
        label="Internal next step (staff only)"
        maxLength={2000}
        {...field("internalNextStep")}
      />
      <SensitiveWarning />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : `Start version ${number}`}
      </Button>
    </form>
  );
}

export function EditVersionForm({ version, onSaved }: { version: VersionDto; onSaved: () => void }) {
  const [initial] = useState({ note: version.note ?? "", fileUrl: version.fileUrl ?? "" });
  const [values, setValues] = useState(initial);
  const save = useSave(
    () => api(`/versions/${version.id}`, { method: "PATCH", body: changedFields(values, initial) }),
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
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <TextAreaField label="Version note (staff only)" maxLength={2000} {...field("note")} />
      <TextField label="File link" type="url" {...field("fileUrl")} />
      <SensitiveWarning />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Save version"}
      </Button>
    </form>
  );
}
