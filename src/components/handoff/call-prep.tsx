"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useState } from "react";

import { ConfirmButton } from "@/components/form-dialog";
import {
  CheckField,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
} from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DISCOVERY_KIND_LABELS,
  DISCOVERY_KINDS,
  DISCOVERY_TOPIC_LABELS,
  DISCOVERY_TOPICS,
} from "@/lib/agent";
import { api } from "@/lib/api";
import type { CallPrepDto } from "@/lib/call-prep";
import type { HandoffDto } from "@/lib/intake-types";
import { SCREEN_REASON_LABELS, screenText } from "@/lib/screen";
import { useUnsavedWarning } from "@/lib/unsaved";

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

function heldBack(line: string) {
  const reasons = screenText(line);
  return reasons.length > 0
    ? `Cannot be said: reads like ${reasons.map((r) => SCREEN_REASON_LABELS[r]).join(" and ")}.`
    : null;
}

function useSaved(projectId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
}

function Wording({
  prep,
  handoffDetails,
}: {
  prep: CallPrepDto;
  handoffDetails?: HandoffDto["details"];
}) {
  const saved = useSaved(prep.projectId);
  const [initial] = useState(() => ({
    packageLines: prep.clearedLines,
    concerns: prep.concernLines.join("\n"),
    hopes: prep.expectationLines.join("\n"),
    tightDeadline: prep.tightDeadline,
  }));
  const [values, setValues] = useState(initial);
  useUnsavedWarning(JSON.stringify(values) !== JSON.stringify(initial));
  const save = useMutation({
    mutationFn: () =>
      api(`/projects/${prep.projectId}/call-prep`, {
        method: "PATCH",
        body: {
          packageLines: values.packageLines,
          concernLines: lines(values.concerns),
          expectationLines: lines(values.hopes),
          tightDeadline: values.tightDeadline,
        },
      }),
    meta: { success: "Call preparation saved" },
    onSuccess: saved,
  });
  const set = (change: Partial<typeof values>) => {
    save.reset();
    setValues((current) => ({ ...current, ...change }));
  };
  const handoffHopes = [
    handoffDetails?.clientExpectations?.trim(),
    ...(handoffDetails?.futureRequirements ?? []),
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <fieldset className="flex flex-col gap-3 text-sm">
          <legend className="mb-2 font-semibold">Plan lines the agent may say</legend>
          {prep.packageLines.length === 0 && (
            <p className="text-muted-foreground">No purchased plan lines are recorded.</p>
          )}
          {prep.packageLines.map((line) => {
            const refusal = heldBack(line);
            return (
              <div key={line} className="flex flex-col gap-1 wrap-anywhere">
                <CheckField
                  label={line}
                  disabled={refusal !== null}
                  checked={values.packageLines.includes(line)}
                  onChange={(checked) =>
                    set({
                      packageLines: checked
                        ? [...values.packageLines, line]
                        : values.packageLines.filter((l) => l !== line),
                    })
                  }
                />
                {refusal && <span className="pl-6.5 text-muted-foreground">{refusal}</span>}
              </div>
            );
          })}
        </fieldset>
        <TextAreaField
          label="Worries the agent may raise gently"
          hint="One per line, worded for the client to hear. Internal notes and concerns are never passed on."
          value={values.concerns}
          onChange={(concerns) => set({ concerns })}
        />
        <div className="flex flex-col gap-2">
          <TextAreaField
            label="What the client hopes for, now or later"
            hint="From the sale: expectations and ideas such as an audiobook. One per line, worded for the client to hear. The agent asks about these."
            value={values.hopes}
            onChange={(hopes) => set({ hopes })}
          />
          {handoffHopes && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => set({ hopes: handoffHopes })}
            >
              <Copy data-icon="inline-start" aria-hidden="true" />
              Copy from handoff
            </Button>
          )}
        </div>
        <CheckField
          label="The client’s target date is tight"
          checked={values.tightDeadline}
          onChange={(tightDeadline) => set({ tightDeadline })}
        />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending} variant="outline" className="self-start">
          Save call preparation
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

const EMPTY = { kind: "answer", topic: "", text: "" };

function Known({ prep }: { prep: CallPrepDto }) {
  const saved = useSaved(prep.projectId);
  const [values, setValues] = useState(EMPTY);
  const path = `/projects/${prep.projectId}/call-prep/notes`;
  const add = useMutation({
    mutationFn: () => api(path, { method: "POST", body: values }),
    meta: { success: "Added" },
    onSuccess: async () => {
      setValues(EMPTY);
      await saved();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`${path}/${id}`, { method: "DELETE" }),
    meta: { success: "Removed" },
    onSettled: saved,
  });
  const field = (name: keyof typeof values) => ({
    value: values[name],
    onChange: (value: string) => {
      add.reset();
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  return (
    <div className="flex flex-col gap-4 text-sm">
      <h3 className="font-semibold">What the client has told us</h3>
      {prep.notes.length === 0 ? (
        <p className="text-muted-foreground">Nothing recorded yet.</p>
      ) : (
        <ul className="divide-y">
          {prep.notes.map((note) => (
            <li key={note.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0">
              <span className="min-w-0 wrap-anywhere">
                {note.text}
                <span className="block text-xs text-muted-foreground">
                  {DISCOVERY_KIND_LABELS[note.kind]}, {DISCOVERY_TOPIC_LABELS[note.topic].toLowerCase()}
                  . {note.who}.
                </span>
              </span>
              {prep.canAddNotes && (
                <ConfirmButton
                  size="sm"
                  variant="outline"
                  disabled={remove.isPending}
                  aria-label={`Remove: ${note.text}`}
                  title="Remove discovery note?"
                  description="This note will be removed from call preparation."
                  confirm="Remove"
                  onConfirm={() => remove.mutate(note.id)}
                >
                  Remove
                </ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <FormError error={remove.error} />
      {prep.canAddNotes && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate();
          }}
        >
          <FieldGroup className="gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label="Kind"
                options={DISCOVERY_KINDS.map((k) => ({ value: k, label: DISCOVERY_KIND_LABELS[k] }))}
                {...field("kind")}
              />
              <SelectField
                label="About"
                placeholder="Choose one"
                options={DISCOVERY_TOPICS.map((t) => ({ value: t, label: DISCOVERY_TOPIC_LABELS[t] }))}
                {...field("topic")}
              />
            </div>
            <TextAreaField
              label="What they told us"
              hint="The agent may mention answers, so it does not ask again. Interests are for the account manager only."
              maxLength={500}
              {...field("text")}
            />
            <FormError error={add.error} />
            <SubmitButton pending={add.isPending} variant="outline" className="self-start">
              Add
            </SubmitButton>
          </FieldGroup>
        </form>
      )}
    </div>
  );
}

/** What the team writes out for the voice agent before it calls about this book. */
export function CallPrep({
  projectId,
  handoffDetails,
}: {
  projectId: string;
  handoffDetails?: HandoffDto["details"];
}) {
  const prep = useQuery({
    queryKey: ["projects", projectId, "call-prep"],
    queryFn: () => api<CallPrepDto>(`/projects/${projectId}/call-prep`),
  });
  return (
    <Section
      title="Preparing for voice calls"
      description="What the agent may use on calls about this book. The project’s PM or an admin sets the wording."
    >
      <FormError error={prep.error} />
      {!prep.data ? (
        !prep.error && <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-6">
          {prep.data.canEdit ? (
            // Started afresh whenever what is saved changes.
            <Wording
              key={JSON.stringify([
                prep.data.clearedLines,
                prep.data.concernLines,
                prep.data.expectationLines,
                prep.data.tightDeadline,
              ])}
              prep={prep.data}
              handoffDetails={handoffDetails}
            />
          ) : (
            <p className="text-sm wrap-anywhere">
              Plan lines: {prep.data.clearedLines.join("; ") || "none"}. Worries to raise:{" "}
              {prep.data.concernLines.join("; ") || "none"}. Hopes:{" "}
              {prep.data.expectationLines.join("; ") || "none"}.
              {prep.data.tightDeadline && " The target date is marked tight."}
            </p>
          )}
          <Known prep={prep.data} />
        </div>
      )}
    </Section>
  );
}
