"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SelectField, SubmitButton, TextField } from "@/components/form-fields";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import { PLAN_CATALOG, PLAN_CODES, type PlanCode } from "@/lib/catalog";
import { BRIEF_TYPE_LABELS } from "@/lib/intake";
import type { PlanDto } from "@/lib/intake-types";
import { formatPriceRange, parseDollars } from "@/lib/money";

import { StaffCautions } from "./staff-cautions";

export function AddPlanForm({
  projectId,
  plans,
  onSaved,
}: {
  projectId: string;
  plans: PlanDto[];
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState({
    planCode: "",
    includedWithId: "",
    price: "",
    startsOn: "",
  });
  const plan = values.planCode ? PLAN_CATALOG[values.planCode as PlanCode] : null;
  // Active purchases that may include the chosen plan at no charge.
  const includers = plans.filter(
    (p) =>
      p.status === "active" && plan && PLAN_CATALOG[p.planCode].complimentaryPlans.includes(plan.code),
  );

  const save = useMutation({
    mutationFn: async () =>
      api(`/projects/${projectId}/plans`, {
        method: "POST",
        body: {
          planCode: values.planCode,
          includedWithId: values.includedWithId || undefined,
          agreedPriceCents: values.includedWithId ? undefined : parseDollars(values.price),
          startsOn: values.startsOn || null,
        },
      }),
    meta: { success: "Plan added" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved();
    },
  });

  const set = (name: keyof typeof values) => (value: string) => {
    save.reset();
    setValues((current) => ({
      ...current,
      [name]: value,
      ...(name === "planCode" ? { includedWithId: "" } : {}),
    }));
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <SelectField
          label="Plan"
          placeholder="Choose a plan"
          value={values.planCode}
          onChange={set("planCode")}
          options={PLAN_CODES.map((code) => ({ value: code, label: PLAN_CATALOG[code].name }))}
        />
        {plan && (
          <div className="flex flex-col gap-2 rounded-lg border bg-background p-3 text-sm">
            <p>
              {plan.description} List price{" "}
              {formatPriceRange(plan.listPrice.minCents, plan.listPrice.maxCents)}.
            </p>
            <details>
              <summary className="cursor-pointer">
                What&apos;s included ({plan.inclusions.length})
              </summary>
              <ul className="mt-1 list-disc pl-5">
                {plan.inclusions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </details>
            {plan.suggestedBriefs.length > 0 && (
              <p className="text-muted-foreground">
                Adding it starts tracking:{" "}
                {plan.suggestedBriefs.map((type) => BRIEF_TYPE_LABELS[type]).join(", ")}.
              </p>
            )}
          </div>
        )}
        {plan && <StaffCautions notes={plan.internalNotes} />}
        {includers.length > 0 && (
          <SelectField
            label="Included at no charge with"
            noneLabel="Not included: bought separately"
            value={values.includedWithId}
            onChange={set("includedWithId")}
            options={includers.map((p) => ({ value: p.id, label: p.name }))}
          />
        )}
        {!values.includedWithId && (
          <TextField
            label="Agreed price in dollars (blank if not confirmed)"
            inputMode="decimal"
            placeholder="1500.00…"
            value={values.price}
            onChange={set("price")}
          />
        )}
        <TextField label="Start date" type="date" value={values.startsOn} onChange={set("startsOn")} />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending} disabled={!plan}>
          Add to project
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
