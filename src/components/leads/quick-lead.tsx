"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SubmitButton, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { LeadDto } from "@/lib/domain";

/** Adds someone who has already paid, without leaving the form that needs them. */
export function QuickLead({
  onAdded,
  onCancel,
}: {
  onAdded: (id: string) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const add = useMutation({
    mutationFn: () =>
      api<LeadDto>("/leads", { method: "POST", body: { name, email, paid: true } }),
    meta: { success: "Lead added" },
    onSuccess: async (lead) => {
      await queryClient.invalidateQueries({ queryKey: ["leads"] });
      onAdded(lead.id);
    },
  });
  // Enter in these fields adds the person. It must not submit the form around them.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (name.trim() && !add.isPending) add.mutate();
  };
  const field = (set: (value: string) => void) => (value: string) => {
    add.reset();
    set(value);
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-background p-3">
      <p className="text-sm text-muted-foreground">
        For someone who has already paid. Anyone else belongs on the Leads page until they do.
      </p>
      <FieldGroup className="gap-3">
        <TextField
          label="Their name"
          value={name}
          onChange={field(setName)}
          onKeyDown={onKeyDown}
        />
        <TextField
          label="Their email (optional)"
          type="email"
          value={email}
          onChange={field(setEmail)}
          onKeyDown={onKeyDown}
        />
      </FieldGroup>
      <FormError error={add.error} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton
          type="button"
          pending={add.isPending}
          pendingLabel="Adding…"
          disabled={!name.trim()}
          onClick={() => add.mutate()}
        >
          Add as paid
        </SubmitButton>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Choose an existing one
        </Button>
      </div>
    </div>
  );
}
