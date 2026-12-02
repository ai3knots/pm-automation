"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { ClientDto } from "@/lib/domain";

export function ClientForm({ client, onSaved }: { client?: ClientDto; onSaved?: () => void }) {
  const queryClient = useQueryClient();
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
    onSuccess: async () => {
      // Project lists show client names, so refresh both.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["clients"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
      ]);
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
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <TextField label="Name" required {...field("name")} />
      <TextField label="Email" type="email" {...field("email")} />
      <TextField label="Phone" type="tel" {...field("phone")} />
      <TextField label="Preferred channel" {...field("preferredChannel")} />
      <TextField label="Time zone" placeholder="America/Chicago" {...field("timeZone")} />
      <SensitiveWarning />
      <FormError error={save.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : client ? "Save changes" : "Create client"}
        </Button>
        {client && save.isSuccess && <span className="text-sm text-muted-foreground">Saved</span>}
      </div>
    </form>
  );
}
