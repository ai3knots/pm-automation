"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { LeadDto } from "@/lib/domain";

export function ClientForm({
  client,
  brands = [],
  onSaved,
}: {
  client: LeadDto & { brandId?: string | null };
  brands?: { id: string; name: string }[];
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [values, setValues] = useState({
    name: client.name,
    email: client.email ?? "",
    phone: client.phone ?? "",
    preferredChannel: client.preferredChannel ?? "",
    timeZone: client.timeZone ?? "",
    notes: client.notes ?? "",
    brandId: client.brandId ?? "",
  });

  const save = useMutation({
    mutationFn: () => {
      const { brandId, ...rest } = values;
      return api<LeadDto>(`/leads/${client.id}`, {
        method: "PATCH",
        body: { ...rest, ...(brands.length > 0 ? { brandId: brandId || null } : {}) },
      });
    },
    meta: { success: "Client saved" },
    onSuccess: async () => {
      // Project lists show these names, so refresh both.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["leads"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
      ]);
      // The page title and tab name come from the server.
      router.refresh();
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
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Save changes</SubmitButton>
      </FieldGroup>
    </form>
  );
}
