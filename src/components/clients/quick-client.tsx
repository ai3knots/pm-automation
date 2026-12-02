"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { ClientDto } from "@/lib/domain";

/** Adds a client without leaving the form that needs one. */
export function QuickClient({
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
    mutationFn: () => api<ClientDto>("/clients", { method: "POST", body: { name, email } }),
    meta: { success: "Client added" },
    onSuccess: async (client) => {
      await queryClient.invalidateQueries({ queryKey: ["clients"] });
      onAdded(client.id);
    },
  });
  // Enter in these fields adds the client. It must not submit the form around them.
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
      <TextField
        label="New client’s name"
        value={name}
        onChange={field(setName)}
        onKeyDown={onKeyDown}
      />
      <TextField
        label="New client’s email (optional)"
        type="email"
        value={email}
        onChange={field(setEmail)}
        onKeyDown={onKeyDown}
      />
      <FormError error={add.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!name.trim() || add.isPending} onClick={() => add.mutate()}>
          {add.isPending ? "Adding…" : "Add client"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Choose an existing one
        </Button>
      </div>
    </div>
  );
}
