"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  CheckboxGroup,
  FormError,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { BRIEF_FIELDS, type BriefField } from "@/lib/brief-fields";
import type { BriefType } from "@/lib/intake";
import type { BriefDto } from "@/lib/intake-types";

type Value = string | string[];

/** A stored answer as the form holds it. */
function toValue(field: BriefField, answer: unknown): Value {
  if (field.kind === "choices") return (answer as string[] | undefined) ?? [];
  if (answer === undefined || answer === null) return "";
  if (field.kind === "yesno") return answer ? "yes" : "no";
  if (field.kind === "lines") return (answer as string[]).join("\n");
  return String(answer);
}

/** What the form holds as an answer, or undefined if left blank. */
function toAnswer(field: BriefField, value: Value) {
  if (Array.isArray(value)) return value.length > 0 ? value : undefined;
  const text = value.trim();
  if (text === "") return undefined;
  if (field.kind === "yesno") return text === "yes";
  if (field.kind === "number") return Number(text);
  if (field.kind === "lines") {
    // Keywords are often pasted as one comma-separated line.
    const separator = field.key === "keywords" ? /[\n,]/ : /\n/;
    return text.split(separator).map((line) => line.trim()).filter(Boolean);
  }
  return text;
}

export function BriefAnswersForm({
  projectId,
  type,
  brief,
  onSaved,
}: {
  projectId: string;
  type: BriefType;
  brief?: BriefDto;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const fields = BRIEF_FIELDS[type];
  const [values, setValues] = useState<Record<string, Value>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, toValue(f, brief?.answers?.[f.key])])),
  );

  const save = useMutation({
    mutationFn: () =>
      api(`/projects/${projectId}/briefs/${type}`, {
        method: "PATCH",
        body: {
          answers: Object.fromEntries(fields.map((f) => [f.key, toAnswer(f, values[f.key])])),
        },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved();
    },
  });

  function set(key: string, value: Value) {
    save.reset();
    setValues((current) => ({ ...current, [key]: value }));
  }

  function control(f: BriefField) {
    const label = f.required ? `${f.label} *` : f.label;
    const text = { label, value: values[f.key] as string, onChange: (v: string) => set(f.key, v) };
    switch (f.kind) {
      case "choices":
        return (
          <CheckboxGroup
            label={label}
            options={f.options!}
            value={values[f.key] as string[]}
            onChange={(v) => set(f.key, v)}
          />
        );
      case "choice":
        return <SelectField {...text} noneLabel="Not answered" options={f.options!} />;
      case "yesno":
        return (
          <SelectField
            {...text}
            noneLabel="Not answered"
            options={[
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" },
            ]}
          />
        );
      case "long":
      case "lines":
        return <TextAreaField {...text} />;
      default:
        return <TextField {...text} type={f.kind} />;
    }
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <p className="text-sm text-muted-foreground">
        Copy the client&apos;s answers. * marks what is needed before the brief can be accepted.
      </p>
      {type === "formatting_publishing" && (
        <p className="text-sm font-medium">
          The client&apos;s form also asks for a publishing account email and password, date of
          birth, address and phone. Do not copy any of those.
        </p>
      )}
      <SensitiveWarning />
      {fields.map((f) => (
        <div key={f.key}>{control(f)}</div>
      ))}
      <FormError error={save.error} />
      <Button type="submit" className="justify-self-start" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Save answers"}
      </Button>
    </form>
  );
}
