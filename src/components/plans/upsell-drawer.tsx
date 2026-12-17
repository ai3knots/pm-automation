"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { FormPanel } from "@/components/form-dialog";
import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import { PLAN_CATALOG, PLAN_CODES, type PlanCode } from "@/lib/catalog";
import { type HealthDto, PITCH_BLOCK_LABELS } from "@/lib/health";
import { parseDollars } from "@/lib/money";

const PLAN_OPTIONS = [
  { value: "__custom__", label: "Custom upsell" },
  ...PLAN_CODES.map((code) => ({ value: code, label: PLAN_CATALOG[code].name })),
];

function UpsellForm({
  projectId,
  bookTitle,
  onClose,
}: {
  projectId: string;
  bookTitle: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [planCode, setPlanCode] = useState<PlanCode | "">("marketing_starter");
  const [customName, setCustomName] = useState("");
  const [priceDollars, setPriceDollars] = useState(
    String(PLAN_CATALOG.marketing_starter.listPrice.minCents / 100),
  );
  const [notes, setNotes] = useState("");
  const [overrideReason, setOverrideReason] = useState("");

  const healthQuery = useQuery({
    queryKey: ["projects", projectId, "health"],
    queryFn: () => api<HealthDto>(`/projects/${projectId}/health`),
  });

  const blocks = healthQuery.data?.pitchBlocks ?? [];

  const mutation = useMutation({
    mutationFn: async () => {
      const unitPriceCents = parseDollars(priceDollars);
      if (unitPriceCents === null || unitPriceCents < 0) {
        throw new Error("Enter a valid price");
      }
      if (blocks.length > 0 && !overrideReason.trim()) {
        throw new Error("Enter an override reason because this client has pitch blocks");
      }
      const itemName = planCode
        ? PLAN_CATALOG[planCode].name
        : customName.trim() || "Custom upsell";

      return api<{ id: string; dealNumber: string }>(`/projects/${projectId}/upsells`, {
        method: "POST",
        body: {
          title: `${bookTitle} — Upsell (${itemName})`,
          notes: notes.trim() || null,
          pitchBlockOverrideReason: blocks.length > 0 ? overrideReason.trim() : undefined,
          items: [
            {
              planCode: planCode || null,
              name: itemName,
              category: planCode ? PLAN_CATALOG[planCode].category : "other",
              unitPriceCents,
              quantity: 1,
            },
          ],
        },
      });
    },
    onSuccess: async (deal) => {
      toast.success(`Recorded upsell deal ${deal.dealNumber}`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["deals"] }),
      ]);
      onClose();
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        {blocks.length > 0 && (
          <Alert variant="destructive" className="border-destructive/30 bg-alert-surface">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>Client has active pitch blocks</AlertTitle>
            <AlertDescription>
              {blocks.map((b) => `${b.bookTitle}: ${PITCH_BLOCK_LABELS[b.reason]}`).join("; ")}.
              Provide an override reason below to proceed.
            </AlertDescription>
          </Alert>
        )}

        <SelectField
          label="Plan or service"
          value={planCode || "__custom__"}
          options={PLAN_OPTIONS}
          onChange={(v) => {
            mutation.reset();
            if (v === "__custom__") {
              setPlanCode("");
            } else {
              const code = v as PlanCode;
              setPlanCode(code);
              setPriceDollars(String(PLAN_CATALOG[code].listPrice.minCents / 100));
            }
          }}
        />

        {!planCode && (
          <TextField
            label="Custom service name"
            value={customName}
            onChange={(v) => {
              mutation.reset();
              setCustomName(v);
            }}
            placeholder="e.g. Audiobook narration"
            required
          />
        )}

        <TextField
          label="Agreed price ($)"
          inputMode="decimal"
          className="tabular-nums"
          value={priceDollars}
          onChange={(v) => {
            mutation.reset();
            setPriceDollars(v);
          }}
          required
        />

        {blocks.length > 0 && (
          <TextAreaField
            label="Pitch block override reason"
            rows={2}
            value={overrideReason}
            onChange={(v) => {
              mutation.reset();
              setOverrideReason(v);
            }}
            placeholder="Why is it safe to pitch/record this upsell?"
            required
          />
        )}

        <TextAreaField
          label="Notes (optional)"
          rows={2}
          value={notes}
          onChange={(v) => {
            mutation.reset();
            setNotes(v);
          }}
        />

        <FormError error={mutation.error ?? healthQuery.error} />

        <div className="flex items-center gap-2">
          <SubmitButton pending={mutation.isPending} pendingLabel="Recording…">
            Record upsell
          </SubmitButton>
          <Button
            type="button"
            variant="outline"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            Cancel
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}

export function UpsellDrawer({
  open,
  onOpenChange,
  projectId,
  bookTitle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  bookTitle: string;
}) {
  return (
    <FormPanel
      title="Record upsell"
      description={`Create an upsell deal for ${bookTitle} and add its package to the project.`}
      side
      open={open}
      onOpenChange={onOpenChange}
    >
      {(close) => <UpsellForm projectId={projectId} bookTitle={bookTitle} onClose={close} />}
    </FormPanel>
  );
}
