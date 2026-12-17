"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  CheckField,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { LeadDto } from "@/lib/domain";

export type OwnerChoice = { id: string; name: string };
export type LeadOptionChoice = { id: string; name: string };

export function LeadForm({
  lead,
  owners = [],
  brands = [],
  sources = [],
  accounts = false,
  onSaved,
}: {
  lead?: LeadDto & { brandId?: string | null; sourceId?: string | null };
  /** Whom the person may give it to. Nobody: the owner is not theirs to change. */
  owners?: OwnerChoice[];
  brands?: LeadOptionChoice[];
  sources?: LeadOptionChoice[];
  /** Account management may leave a lead without an owner, or add one as already paid. */
  accounts?: boolean;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [values, setValues] = useState({
    name: lead?.name ?? "",
    email: lead?.email ?? "",
    phone: lead?.phone ?? "",
    preferredChannel: lead?.preferredChannel ?? "",
    timeZone: lead?.timeZone ?? "",
    notes: lead?.notes ?? "",
    ownerId: lead?.ownerId ?? "",
    brandId: lead?.brandId ?? "",
    sourceId: lead?.sourceId ?? "",
  });
  const [paid, setPaid] = useState(false);

  const save = useMutation({
    mutationFn: () => {
      const { ownerId, brandId, sourceId, ...rest } = values;
      return api<LeadDto>(lead ? `/leads/${lead.id}` : "/leads", {
        method: lead ? "PATCH" : "POST",
        body: {
          ...rest,
          ...(owners.length > 0 ? { ownerId } : {}),
          ...(brands.length > 0 ? { brandId: brandId || null } : {}),
          ...(sources.length > 0 ? { sourceId: sourceId || null } : {}),
          ...(!lead && paid ? { paid } : {}),
        },
      });
    },
    meta: { success: lead ? "Lead saved" : "Lead added" },
    onSuccess: async () => {
      // Project lists show these names, so refresh both.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["leads"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
      ]);
      // The page title and tab name come from the server.
      if (lead) router.refresh();
      onSaved?.();
    },
  });

  const field = (name: keyof typeof values) => ({
    value: values[name],
    onChange: (value: string) => {
      save.reset();
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  const choices = owners.map((person) => ({ value: person.id, label: person.name }));
  // Whoever has it now stays listed, even if they could no longer be given it.
  if (lead?.ownerId && !owners.some((person) => person.id === lead.ownerId)) {
    choices.push({ value: lead.ownerId, label: lead.ownerName ?? "Current owner" });
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <TextField label="Name" required {...field("name")} />
        <TextField label="Email" type="email" {...field("email")} />
        <TextField label="Phone" type="tel" {...field("phone")} />
        <TextField
          label="Preferred channel"
          hint="For example email, phone call or WhatsApp."
          {...field("preferredChannel")}
        />
        <TextField label="Time zone" placeholder="America/Chicago…" {...field("timeZone")} />
        <TextAreaField
          label="Notes"
          hint="For the team. Voice agents are never given these."
          rows={3}
          {...field("notes")}
        />
        {brands.length > 0 && (
          <SelectField
            label="Brand"
            noneLabel="None"
            placeholder="Choose brand…"
            options={brands.map((b) => ({ value: b.id, label: b.name }))}
            {...field("brandId")}
          />
        )}
        {sources.length > 0 && (
          <SelectField
            label="Lead source"
            noneLabel="None"
            placeholder="Choose source…"
            options={sources.map((s) => ({ value: s.id, label: s.name }))}
            {...field("sourceId")}
          />
        )}
        {owners.length > 0 && (
          <SelectField
            label="Lead owner"
            noneLabel={accounts ? "No owner" : undefined}
            placeholder="You"
            options={choices}
            {...field("ownerId")}
          />
        )}
        {!lead && accounts && (
          <CheckField
            label="Has already paid, such as a returning client"
            checked={paid}
            onChange={(checked) => {
              save.reset();
              setPaid(checked);
            }}
          />
        )}
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>{lead ? "Save changes" : "Add lead"}</SubmitButton>
      </FieldGroup>
    </form>
  );
}
