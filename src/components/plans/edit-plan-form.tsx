"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useState } from "react";

import { FormError, SelectField, SubmitButton, TextField } from "@/components/form-fields";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import { PURCHASE_STATUSES, PURCHASE_STATUS_LABELS } from "@/lib/catalog";
import { REVISION_POLICIES, REVISION_POLICY_LABELS } from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import type { PlanDto } from "@/lib/intake-types";
import { parseDollars, toDollars } from "@/lib/money";

export function EditPlanForm({ plan, onSaved }: { plan: PlanDto; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [initial] = useState({
    price: toDollars(plan.agreedPriceCents),
    startsOn: plan.startsOn ?? "",
    endsOn: plan.endsOn ?? "",
    revisionPolicy: plan.revisionPolicy ?? "",
    revisionRounds: String(plan.revisionRounds ?? ""),
    status: plan.status,
  });
  const [values, setValues] = useState<Record<keyof typeof initial, string>>(initial);
  const cancelling = values.status === "cancelled" && initial.status !== "cancelled";

  const save = useMutation({
    mutationFn: async () => {
      const changed = changedFields(values, initial);
      const { price, startsOn, endsOn, revisionPolicy, revisionRounds, status } = changed;
      const revisions =
        revisionPolicy === undefined && revisionRounds === undefined
          ? {}
          : {
              revisionPolicy: values.revisionPolicy || null,
              revisionRounds:
                values.revisionPolicy === "limited" && values.revisionRounds !== ""
                  ? Number(values.revisionRounds)
                  : null,
            };
      return api(`/plans/${plan.id}`, {
        method: "PATCH",
        body: {
          agreedPriceCents: price === undefined ? undefined : parseDollars(price),
          startsOn: startsOn === undefined ? undefined : startsOn || null,
          endsOn: endsOn === undefined ? undefined : endsOn || null,
          status,
          ...revisions,
        },
      });
    },
    meta: { success: "Plan saved" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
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
        {plan.includedWithId ? (
          <p className="text-sm text-muted-foreground">Included at no charge with another plan.</p>
        ) : (
          <TextField
            label="Agreed price in dollars (blank if not confirmed)"
            inputMode="decimal"
            {...field("price")}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Start date" type="date" {...field("startsOn")} />
          <TextField label="End date" type="date" {...field("endsOn")} />
        </div>
        <SelectField
          label="Revision rule"
          noneLabel="Not confirmed"
          options={REVISION_POLICIES.map((value) => ({ value, label: REVISION_POLICY_LABELS[value] }))}
          {...field("revisionPolicy")}
        />
        {values.revisionPolicy === "limited" && (
          <TextField
            label="Revision rounds included"
            type="number"
            min={0}
            max={99}
            required
            {...field("revisionRounds")}
          />
        )}
        <SelectField
          label="Purchase status"
          options={PURCHASE_STATUSES.map((value) => ({ value, label: PURCHASE_STATUS_LABELS[value] }))}
          {...field("status")}
        />
        {cancelling && (
          <Alert variant="destructive" className="border-destructive/30 bg-alert-surface">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>This cancels the purchase</AlertTitle>
            <AlertDescription>
              It stops setting a revision allowance, so rounds on this project may be counted
              differently, and it drops out of the handoff’s package. It stays listed as cancelled.
            </AlertDescription>
          </Alert>
        )}
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending} variant={cancelling ? "destructive" : "default"}>
          {cancelling ? "Cancel this plan" : "Save changes"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
