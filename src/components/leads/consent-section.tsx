"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormDialog } from "@/components/form-dialog";
import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  ToggleField,
} from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { ToneBadge } from "@/components/status";
import { FieldGroup } from "@/components/ui/field";
import {
  type ClientConsentDto,
  CONSENT_KIND_LABELS,
  CONSENT_KINDS,
  CONSENT_METHOD_LABELS,
  CONSENT_METHODS,
  type ConsentEventDto,
} from "@/lib/agent";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

function ConsentForm({ clientId, onSaved }: { clientId: string; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState({ kind: "", granted: "", method: "", evidence: "" });
  const save = useMutation({
    mutationFn: () =>
      api(`/leads/${clientId}/consent`, {
        method: "POST",
        body: { ...values, granted: values.granted === "" ? undefined : values.granted === "yes" },
      }),
    meta: { success: "Answer recorded" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["leads", clientId] });
      onSaved();
    },
  });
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
      <FieldGroup className="gap-4">
        <SensitiveWarning />
        <SelectField
          label="About"
          placeholder="Choose one"
          options={CONSENT_KINDS.map((k) => ({ value: k, label: CONSENT_KIND_LABELS[k] }))}
          {...field("kind")}
        />
        <ToggleField
          label="Their answer"
          options={[
            { value: "yes", label: "Agreed" },
            { value: "no", label: "Said no, or withdrew" },
          ]}
          {...field("granted")}
        />
        <SelectField
          label="How they told us"
          placeholder="Choose one"
          // Answers given on a call are written by the call itself.
          options={CONSENT_METHODS.filter((m) => m !== "on_call").map((m) => ({
            value: m,
            label: CONSENT_METHOD_LABELS[m],
          }))}
          {...field("method")}
        />
        <TextAreaField
          label="What shows this?"
          hint="For example the date of their email, or what they said and to whom."
          required
          maxLength={2000}
          {...field("evidence")}
        />
        <FormError error={save.error} />
        <p className="text-sm text-muted-foreground">
          Answers are kept as history and cannot be edited. The latest one counts.
        </p>
        <SubmitButton pending={save.isPending} className="self-start">
          Record answer
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

function line(event: ConsentEventDto, timeZone: string) {
  return `${CONSENT_METHOD_LABELS[event.method]}. Recorded by ${event.recordedBy}, ${formatDateTime(event.createdAt, timeZone)}: ${event.evidence}`;
}

const Answer = ({ granted }: { granted: boolean | undefined }) =>
  granted === undefined ? (
    <ToneBadge tone="idle">Not recorded</ToneBadge>
  ) : granted ? (
    <ToneBadge tone="done">Agreed</ToneBadge>
  ) : (
    <ToneBadge tone="alert">Said no</ToneBadge>
  );

/** What this client has agreed to about calls with a voice agent. */
export function ConsentSection({
  clientId,
  initialConsent,
  timeZone,
}: {
  clientId: string;
  initialConsent: ClientConsentDto;
  timeZone: string;
}) {
  const consent = useQuery({
    queryKey: ["leads", clientId, "consent"],
    queryFn: () => api<ClientConsentDto>(`/leads/${clientId}/consent`),
    initialData: initialConsent,
  });
  const { current, history } = consent.data;

  return (
    <Section
      title="AI call consent"
      description="Clients are told about AI and recorded calls at the sales call, so agents do not ask. If they say no to either, no agent can work on their books."
      actions={
        <FormDialog title="Record an answer" variant="outline" size="sm">
          {(close) => <ConsentForm clientId={clientId} onSaved={close} />}
        </FormDialog>
      }
    >
      <FormError error={consent.error} />
      <ul className="divide-y text-sm">
        {current.map(({ kind, latest }) => (
          <li key={kind} className="flex flex-col items-start gap-1 py-3 first:pt-0 last:pb-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{CONSENT_KIND_LABELS[kind]}</span>
              <Answer granted={latest?.granted} />
            </span>
            {latest && (
              <span className="text-xs wrap-anywhere text-muted-foreground">
                {line(latest, timeZone)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Every answer ({history.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {history.map((event) => (
              <li key={event.id} className="wrap-anywhere">
                {CONSENT_KIND_LABELS[event.kind]}: {event.granted ? "agreed" : "said no"}.{" "}
                {line(event, timeZone)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}
