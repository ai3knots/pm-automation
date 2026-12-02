"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, TextAreaField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

function NoteForm({
  path,
  extra,
  label,
  submit,
  onDone,
}: {
  path: string;
  extra?: object;
  label: string;
  submit: string;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => api(path, { method: "POST", body: { note, ...extra } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onDone();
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
      <TextAreaField label={label} required maxLength={2000} value={note} onChange={setNote} />
      <p className="text-xs text-muted-foreground">Staff only, and kept for good.</p>
      <SensitiveWarning />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : submit}
      </Button>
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
      onDone={onDone}
    />
  );
}
