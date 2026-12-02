"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SubmitButton, TextAreaField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";

function NoteForm({
  path,
  extra,
  label,
  submit,
  success,
  onDone,
}: {
  path: string;
  extra?: object;
  label: string;
  submit: string;
  success: string;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => api(path, { method: "POST", body: { note, ...extra } }),
    meta: { success },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onDone();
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
        <TextAreaField label={label} required maxLength={2000} value={note} onChange={setNote} />
        <p className="text-sm text-muted-foreground">Staff only, and kept for good.</p>
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>{submit}</SubmitButton>
      </FieldGroup>
    </form>
  );
}

export function ApproveComplimentaryForm({
  deliverableId,
  roundEventId,
  onDone,
}: {
  deliverableId: string;
  roundEventId?: string;
  onDone: () => void;
}) {
  return (
    <NoteForm
      path={`/deliverables/${deliverableId}/complimentary`}
      extra={{ roundEventId }}
      label="What is being given at no charge, and why"
      submit="Approve as complimentary"
      success="Complimentary approval recorded"
      onDone={onDone}
    />
  );
}

export function WithdrawComplimentaryForm({ id, onDone }: { id: string; onDone: () => void }) {
  return (
    <NoteForm
      path={`/complimentary/${id}/withdraw`}
      label="Why it is being withdrawn"
      submit="Withdraw approval"
      success="Complimentary approval withdrawn"
      onDone={onDone}
    />
  );
}
