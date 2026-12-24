"use client";

// What the client agreed to: the list the cards, the forms, the agent and June work from. The
// plan is only where it started, so its name stands beside the list, not in place of it.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { FormDialog } from "@/components/form-dialog";
import {
  CheckboxGroup,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { describeTerm, Facts } from "@/components/plans/plan-facts";
import { FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field";
import {
  agreedPlatforms,
  agreedServices,
  type AgreedServicesDto,
  leftOut,
  type Service,
} from "@/lib/agreed-services";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import type { StatusProjectDto } from "@/lib/domain";
import type { PublishingPlatform } from "@/lib/intake";
import type { PackagePlanDto } from "@/lib/intake-types";

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

function AgreedForm({ projectId, agreed, onSaved }: { projectId: string; agreed: AgreedServicesDto; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState(() => ({
    services: agreedServices(agreed).map((s) => s.key as string),
    platforms: agreedPlatforms(agreed).map((p) => p.key as string),
    items: agreed.items.filter((i) => i.agreed).map((i) => i.text),
    extra: "",
    reason: "",
    startedCards: {} as Record<string, string>,
  }));
  const dropped = agreed.services.filter((s) => s.agreed && !values.services.includes(s.key)).map((s) => s.key);
  const stopped = agreed.cards.filter((c) => dropped.includes(c.service));
  const started = stopped.filter((c) => c.started);
  const unstarted = stopped.filter((c) => !c.started);

  const save = useMutation({
    mutationFn: () =>
      api<AgreedServicesDto>(`/projects/${projectId}/agreed-services`, {
        method: "PATCH",
        body: {
          services: values.services as Service[],
          platforms: values.platforms as PublishingPlatform[],
          items: [...values.items, ...lines(values.extra)],
          reason: values.reason,
          startedCards: Object.fromEntries(started.flatMap((c) => (values.startedCards[c.id] ? [[c.id, values.startedCards[c.id]]] : []))),
          version: agreed.version,
        },
      }),
    meta: { success: "Agreed services saved" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved();
    },
  });
  const set = (change: Partial<typeof values>) => {
    save.reset();
    setValues((current) => ({ ...current, ...change }));
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-5">
        <CheckboxGroup
          label="Services"
          options={agreed.services.map((s) => ({ value: s.key, label: s.label }))}
          value={values.services}
          onChange={(services) => set({ services })}
        />
        <CheckboxGroup
          label="Publishing platforms"
          options={agreed.platforms.map((p) => ({ value: p.key, label: p.label }))}
          value={values.platforms}
          onChange={(platforms) => set({ platforms })}
        />
        {agreed.items.length > 0 && (
          <CheckboxGroup
            label="Everything else"
            options={agreed.items.map((i) => ({ value: i.text, label: i.text }))}
            value={values.items}
            onChange={(items) => set({ items })}
          />
        )}
        <TextAreaField
          label="Something not listed"
          hint="One per line. This adds it to the list only: add its card yourself if it needs one."
          rows={2}
          value={values.extra}
          onChange={(extra) => set({ extra })}
        />
        {started.length > 0 && (
          <FieldSet className="gap-3">
            <FieldLegend variant="label">Work already started</FieldLegend>
            {started.map((card) => (
              <SelectField
                key={card.id}
                label={`${card.title} (${card.stage})`}
                placeholder="Choose what happens to it"
                options={[
                  { value: "cancel", label: "Cancel the card" },
                  { value: "finish", label: "Finish this work" },
                ]}
                value={values.startedCards[card.id] ?? ""}
                onChange={(choice) => set({ startedCards: { ...values.startedCards, [card.id]: choice } })}
              />
            ))}
          </FieldSet>
        )}
        {unstarted.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Not started yet, so {unstarted.length === 1 ? "this card" : "these cards"} will be cancelled:{" "}
            {unstarted.map((c) => c.title).join(", ")}.
          </p>
        )}
        <TextField
          label="Why it changed"
          required
          maxLength={300}
          value={values.reason}
          onChange={(reason) => set({ reason })}
        />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending} className="self-start">
          Save changes
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

export function AgreedServices({
  project,
  plans,
  initial,
  timeZone,
}: {
  project: StatusProjectDto;
  plans: PackagePlanDto[];
  initial: AgreedServicesDto;
  timeZone: string;
}) {
  const query = useQuery({
    queryKey: ["projects", project.id, "agreed-services"],
    queryFn: () => api<AgreedServicesDto>(`/projects/${project.id}/agreed-services`),
    initialData: initial,
  });
  const agreed = query.data;
  const services = agreedServices(agreed).map((s) => s.label);
  const platforms = agreedPlatforms(agreed).map((p) => p.label);
  const items = agreed.items.filter((i) => i.agreed);
  const out = leftOut(agreed);
  // Typed by hand on projects from before plans were recorded.
  const manual: [string, string | null][] = agreed.known
    ? []
    : [
        ["Package", project.package],
        ["Platforms", project.platforms],
        ["Also included", project.inclusions],
      ];

  return (
    <Section
      title="Agreed services"
      description={
        agreed.planNames.length > 0
          ? `Started from the ${agreed.planNames.join(" and ")}.`
          : "No purchased plan is recorded."
      }
      actions={
        agreed.canEdit && (
          <FormDialog
            title="Change agreed services"
            description="Cards, forms, the agent and June follow this list. Prices do not change."
            trigger="Change"
            variant="outline"
            size="sm"
            icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
            wide
          >
            {(close) => <AgreedForm projectId={project.id} agreed={agreed} onSaved={close} />}
          </FormDialog>
        )
      }
    >
      <FormError error={query.error} />
      <Facts
        items={
          agreed.known
            ? [
                ["Services", services.join(", ") || "None"],
                [
                  "Platforms",
                  platforms.join(", ") ||
                    (agreed.unnamedPlatforms ? `${agreed.unnamedPlatforms} platforms (not named)` : "Not decided"),
                ],
                ...(out.length > 0 ? [["Not agreed", out.join("; ")] as [string, string]] : []),
                ...plans.flatMap((plan): [string, string][] => {
                  const term = describeTerm(plan);
                  return term ? [["Term", term]] : [];
                }),
              ]
            : manual.map(([label, value]): [string, string] => [label, value ?? "Not confirmed"])
        }
      />
      {items.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">Everything else ({items.length})</summary>
          <ul className="mt-1 list-disc pl-5">
            {items.map((item) => (
              <li key={item.text} className="wrap-anywhere">
                {item.text}
                {item.source === "sale" && <span className="text-muted-foreground"> (promised at sale)</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {agreed.lastChange && (
        <p className="text-sm text-muted-foreground wrap-anywhere">
          Changed {formatDateTime(agreed.lastChange.at, timeZone)}
          {agreed.lastChange.by && ` by ${agreed.lastChange.by}`}: {agreed.lastChange.reason}
        </p>
      )}
      <Link
        className="self-start text-sm text-primary underline underline-offset-4"
        href={`/projects/${project.id}/plans`}
      >
        {plans.length > 0 ? "Manage plans" : "Add a purchased plan"}
      </Link>
    </Section>
  );
}
