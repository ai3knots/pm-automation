"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  CheckField,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import { LOGGABLE_KINDS, type TimelineEntryDto, TIMELINE_KIND_LABELS } from "@/lib/domain";
import { useUnsavedWarning } from "@/lib/unsaved";

/** Logs an interaction or, when `corrects` is given, a correction of an earlier entry. */
export function InteractionForm({
  projectId,
  corrects,
  onSaved,
}: {
  projectId: string;
  corrects?: TimelineEntryDto;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const blank = {
    kind: corrects && corrects.kind !== "record_change" ? corrects.kind : "note",
    when: "",
    summary: corrects?.summary ?? "",
    // Never carried over: marking something client-safe is always a fresh decision.
    clientSafe: false,
  };
  const [values, setValues] = useState(blank);
  useUnsavedWarning(JSON.stringify(values) !== JSON.stringify(blank));

  const save = useMutation({
    mutationFn: () =>
      api(`/projects/${projectId}/timeline`, {
        method: "POST",
        body: {
          kind: values.kind,
          summary: values.summary,
          clientSafe: values.clientSafe,
          correctsEntryId: corrects?.id,
          // Typed in the browser's own time. A correction keeps the original time by default.
          occurredAt: values.when ? new Date(values.when).toISOString() : corrects?.occurredAt,
        },
      }),
    meta: { success: corrects ? "Correction saved" : "Added to the timeline" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      setValues(blank);
      onSaved?.();
    },
  });

  function set<K extends keyof typeof values>(name: K, value: (typeof values)[K]) {
    save.reset();
    setValues((current) => ({ ...current, [name]: value }));
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <SensitiveWarning />
        {corrects && (
          <p className="text-sm text-muted-foreground">
            The original stays on the timeline, marked as corrected, and is no longer offered as
            something to tell the client.
          </p>
        )}
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <SelectField
            label="Kind"
            value={values.kind}
            onChange={(value) => set("kind", value as typeof values.kind)}
            options={LOGGABLE_KINDS.map((value) => ({ value, label: TIMELINE_KIND_LABELS[value] }))}
          />
          <TextField
            label={corrects ? "When (blank keeps the original)" : "When (blank means now)"}
            type="datetime-local"
            hint="In your computer’s time zone."
            value={values.when}
            onChange={(value) => set("when", value)}
          />
        </div>
        <TextAreaField
          label={corrects ? "Corrected summary" : "Summary"}
          required
          maxLength={2000}
          value={values.summary}
          onChange={(value) => set("summary", value)}
        />
        <CheckField
          label="Safe to tell the client"
          checked={values.clientSafe}
          onChange={(checked) => set("clientSafe", checked)}
        />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending} className="self-start">
          {corrects ? "Save correction" : "Add to timeline"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
