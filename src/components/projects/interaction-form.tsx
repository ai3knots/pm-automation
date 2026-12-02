"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { FormError, SelectField, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { LOGGABLE_KINDS, type TimelineEntryDto, TIMELINE_KIND_LABELS } from "@/lib/domain";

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
  const summaryId = useId();
  const clientSafeId = useId();
  const blank = {
    kind: corrects && corrects.kind !== "record_change" ? corrects.kind : "note",
    when: "",
    summary: corrects?.summary ?? "",
    // Never carried over: marking something client-safe is always a fresh decision.
    clientSafe: false,
  };
  const [values, setValues] = useState(blank);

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
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      {corrects && (
        <p className="text-sm text-muted-foreground">
          The original stays on the timeline, marked as corrected, and is no longer offered as
          something to tell the client.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Kind"
          value={values.kind}
          onChange={(value) => set("kind", value as typeof values.kind)}
          options={LOGGABLE_KINDS.map((value) => ({ value, label: TIMELINE_KIND_LABELS[value] }))}
        />
        <TextField
          label={corrects ? "When (blank keeps the original)" : "When (blank means now)"}
          type="datetime-local"
          value={values.when}
          onChange={(value) => set("when", value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={summaryId}>{corrects ? "Corrected summary" : "Summary"}</Label>
        <Textarea
          id={summaryId}
          required
          maxLength={2000}
          value={values.summary}
          onChange={(event) => set("summary", event.target.value)}
        />
      </div>
      <SensitiveWarning />
      <div className="flex items-center gap-2">
        <Checkbox
          id={clientSafeId}
          checked={values.clientSafe}
          onCheckedChange={(checked) => set("clientSafe", checked === true)}
        />
        <Label htmlFor={clientSafeId}>Safe to tell the client</Label>
      </div>
      <FormError error={save.error} />
      <Button type="submit" className="justify-self-start" disabled={save.isPending}>
        {save.isPending ? "Saving…" : corrects ? "Save correction" : "Add to timeline"}
      </Button>
    </form>
  );
}
