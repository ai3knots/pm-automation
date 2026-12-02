"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { FormError, SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { optionsFrom } from "@/lib/brief-fields";
import { MANUSCRIPT_STATUSES, MANUSCRIPT_STATUS_LABELS } from "@/lib/intake";
import type { HandoffDto } from "@/lib/intake-types";

/** An ISO time as the date-and-time input wants it, in the browser's own time. */
function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function toValues(details: HandoffDto["details"]) {
  return {
    manuscriptStatus: details?.manuscriptStatus ?? "",
    manuscriptWordCount: String(details?.manuscriptWordCount ?? ""),
    manuscriptNotes: details?.manuscriptNotes ?? "",
    clientExpectations: details?.clientExpectations ?? "",
    promises: details?.promises?.join("\n") ?? "",
    noPromises: details?.promises?.length === 0,
    futureRequirements: details?.futureRequirements?.join("\n") ?? "",
    noFutureRequirements: details?.futureRequirements?.length === 0,
    welcomeCallAt: toLocalInput(details?.welcomeCallAt),
  };
}

type Values = Record<keyof ReturnType<typeof toValues>, string | boolean>;

/** The form as the API expects it. For the lists, empty means "none" and null "not asked". */
function toBody(values: Values) {
  const text = (key: keyof Values) => (values[key] as string).trim() || null;
  const list = (key: "promises" | "futureRequirements", none: boolean) => {
    if (none) return [];
    const items = (values[key] as string).split("\n").map((line) => line.trim()).filter(Boolean);
    return items.length > 0 ? items : null;
  };
  return {
    manuscriptStatus: text("manuscriptStatus"),
    manuscriptWordCount: text("manuscriptWordCount") && Number(values.manuscriptWordCount),
    manuscriptNotes: text("manuscriptNotes"),
    clientExpectations: text("clientExpectations"),
    promises: list("promises", values.noPromises as boolean),
    futureRequirements: list("futureRequirements", values.noFutureRequirements as boolean),
    welcomeCallAt: values.welcomeCallAt
      ? new Date(values.welcomeCallAt as string).toISOString()
      : null,
  };
}

function None({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
    </div>
  );
}

export function HandoffForm({ handoff }: { handoff: HandoffDto }) {
  const queryClient = useQueryClient();
  // What was last saved, to tell which fields this person changed.
  const [initial, setInitial] = useState<Values>(() => toValues(handoff.details));
  const [values, setValues] = useState(initial);

  const save = useMutation({
    mutationFn: () => {
      const before = toBody(initial);
      const changed = Object.entries(toBody(values)).filter(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof typeof before]),
      );
      return api(`/projects/${handoff.projectId}/handoff`, {
        method: "PATCH",
        body: Object.fromEntries(changed),
      });
    },
    onSuccess: async () => {
      setInitial(values);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  function set(key: keyof Values, value: string | boolean) {
    save.reset();
    setValues((current) => ({ ...current, [key]: value }));
  }
  const text = (key: keyof Values) => ({
    value: values[key] as string,
    onChange: (value: string) => set(key, value),
  });

  return (
    <form
      className="grid max-w-2xl gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Manuscript status"
          noneLabel="Not confirmed"
          options={optionsFrom(MANUSCRIPT_STATUSES, MANUSCRIPT_STATUS_LABELS)}
          {...text("manuscriptStatus")}
        />
        <TextField label="Word count" type="number" min={0} {...text("manuscriptWordCount")} />
      </div>
      <TextAreaField label="Manuscript notes" {...text("manuscriptNotes")} />
      <TextAreaField label="Client expectations" {...text("clientExpectations")} />
      <div className="grid gap-2">
        <TextAreaField
          label="Promises made during the sale (one per line)"
          disabled={values.noPromises as boolean}
          {...text("promises")}
        />
        <None
          label="No promises were made"
          checked={values.noPromises as boolean}
          onChange={(checked) => set("noPromises", checked)}
        />
      </div>
      <div className="grid gap-2">
        <TextAreaField
          label="Potential future requirements (one per line)"
          disabled={values.noFutureRequirements as boolean}
          {...text("futureRequirements")}
        />
        <None
          label="No future requirements identified"
          checked={values.noFutureRequirements as boolean}
          onChange={(checked) => set("noFutureRequirements", checked)}
        />
      </div>
      <TextField
        label="Welcome call time (your local time)"
        type="datetime-local"
        {...text("welcomeCallAt")}
      />
      <p className="text-xs text-muted-foreground">
        Changes here, including earlier wording, are kept on the timeline for good.
      </p>
      <SensitiveWarning />
      <FormError error={save.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save handoff"}
        </Button>
        {save.isSuccess && (
          <span role="status" className="text-sm text-muted-foreground">
            Handoff saved
          </span>
        )}
      </div>
    </form>
  );
}
