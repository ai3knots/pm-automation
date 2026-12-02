"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { FormError, SubmitButton, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { ClientDto } from "@/lib/domain";

export function ClientForm({ client, onSaved }: { client?: ClientDto; onSaved?: () => void }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [values, setValues] = useState({
    name: client?.name ?? "",
    email: client?.email ?? "",
    phone: client?.phone ?? "",
    preferredChannel: client?.preferredChannel ?? "",
    timeZone: client?.timeZone ?? "",
  });

  const save = useMutation({
    mutationFn: () =>
      api<ClientDto>(client ? `/clients/${client.id}` : "/clients", {
        method: client ? "PATCH" : "POST",
        body: values,
      }),
    meta: { success: client ? "Client saved" : "Client created" },
    onSuccess: async () => {
      // Project lists show client names, so refresh both.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["clients"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
      ]);
      // The page title and tab name come from the server.
      if (client) router.refresh();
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
        <SensitiveWarning />
        <TextField label="Name" required {...field("name")} />
        <TextField label="Email" type="email" {...field("email")} />
        <TextField label="Phone" type="tel" {...field("phone")} />
        <TextField
          label="Preferred channel"
          hint="For example email, phone call or WhatsApp."
          {...field("preferredChannel")}
        />
        <TextField label="Time zone" placeholder="America/Chicago…" {...field("timeZone")} />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>
          {client ? "Save changes" : "Create client"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
