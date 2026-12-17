"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";

import { CheckboxGroup, SelectField, TextAreaField, TextField } from "@/components/form-fields";
import { SaveBar } from "@/components/layout/save-bar";
import { Section } from "@/components/layout/section";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { BRIEF_FIELDS, BRIEF_SECTIONS, type BriefField } from "@/lib/brief-fields";
import { answerId, type AnswerValue, toAnswers, toValues } from "@/lib/brief-values";
import { useDraft } from "@/lib/draft";
import type { BriefType } from "@/lib/intake";
import type { BriefDto } from "@/lib/intake-types";
import { useUnsavedWarning } from "@/lib/unsaved";

import { BriefProgress } from "./brief-progress-panel";

function Control({
  field,
  value,
  onChange,
}: {
  field: BriefField;
  value: AnswerValue;
  onChange: (value: AnswerValue) => void;
}) {
  const label = field.required ? `${field.label} *` : field.label;
  const hint =
    field.required && toAnswers([field], { [field.key]: value })[field.key] === undefined
      ? "Needed before the brief can be accepted."
      : undefined;
  const text = { label, hint, value: value as string, onChange };
  switch (field.kind) {
    case "choices":
      return (
        <CheckboxGroup
          label={label}
          hint={hint}
          options={field.options!}
          value={value as string[]}
          onChange={onChange}
        />
      );
    case "choice":
      return <SelectField {...text} noneLabel="Not answered" options={field.options!} />;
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
      return <TextField {...text} type={field.kind} />;
  }
}

/** The client's answers, group by group, with what is still needed beside them. */
export function BriefAnswersForm({
  projectId,
  type,
  brief,
}: {
  projectId: string;
  type: BriefType;
  brief?: BriefDto;
}) {
  const queryClient = useQueryClient();
  const fields = BRIEF_FIELDS[type];
  const draft = useDraft(toValues(type, brief?.answers));
  useUnsavedWarning(draft.dirty);

  const save = useMutation({
    mutationFn: (values: Record<string, AnswerValue>) =>
      api(`/projects/${projectId}/briefs/${type}`, {
        method: "PATCH",
        body: { answers: toAnswers(fields, values) },
      }),
    onSuccess: async (_data, sent) => {
      draft.accept(sent);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="lg:sticky lg:top-6 lg:col-start-2 lg:row-start-1">
        <BriefProgress
          projectId={projectId}
          type={type}
          brief={brief}
          typed={toAnswers(fields, draft.values)}
          dirty={draft.dirty}
        />
      </div>
      <form
        className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5 lg:col-start-1 lg:row-start-1"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(draft.values);
        }}
      >
        <p className="text-sm text-muted-foreground">
          Copy the client’s answers. * marks what is needed before the brief can be accepted.
        </p>
        {type === "formatting_publishing" && (
          <Alert className="border-theirs/30 bg-theirs-surface text-theirs">
            <ShieldAlert aria-hidden="true" />
            <AlertTitle>Do not copy personal or login details</AlertTitle>
            <AlertDescription>
              The client’s form also asks for a publishing account email and password, date of
              birth, address and phone. Do not copy any of those.
            </AlertDescription>
          </Alert>
        )}
        {BRIEF_SECTIONS[type].map((section) => (
          <Section key={section.title} title={section.title} plain className="border-t pt-4">
            <div className="flex max-w-2xl flex-col gap-5">
              {section.keys.map((key) => {
                const field = fields.find((f) => f.key === key)!;
                return (
                  <div key={key} id={answerId(key)} className="scroll-mt-6">
                    <Control
                      field={field}
                      value={draft.values[key]}
                      onChange={(value) => {
                        save.reset();
                        draft.set(key, value);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </Section>
        ))}
        <SaveBar
          label="Save answers"
          dirty={draft.dirty}
          pending={save.isPending}
          error={save.error}
          saved={save.isSuccess ? "Answers saved" : null}
        />
      </form>
    </div>
  );
}
