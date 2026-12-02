"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { CreateDialog } from "@/components/create-dialog";
import { FormError, SelectField, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";
import { MIN_PASSWORD_LENGTH, ROLE_LABELS, STAFF_ROLES, type StaffDto } from "@/lib/domain";

const roleOptions = STAFF_ROLES.map((value) => ({ value, label: ROLE_LABELS[value] }));

function useSaveStaff(onSaved?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: object }) =>
      api<StaffDto>(id ? `/staff/${id}` : "/staff", { method: id ? "PATCH" : "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["staff"] });
      onSaved?.();
    },
  });
}

function NewStaffForm({ onSaved }: { onSaved: () => void }) {
  const [values, setValues] = useState({ name: "", email: "", role: "pm", password: "" });
  const save = useSaveStaff(onSaved);
  const field = (name: keyof typeof values) => ({
    value: values[name],
    onChange: (value: string) => setValues((current) => ({ ...current, [name]: value })),
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ body: values });
      }}
    >
      <TextField label="Name" required {...field("name")} />
      <TextField label="Email" type="email" required {...field("email")} />
      <SelectField label="Role" options={roleOptions} {...field("role")} />
      <TextField
        label={`Temporary password (${MIN_PASSWORD_LENGTH}+ characters)`}
        type="password"
        autoComplete="new-password"
        required
        minLength={MIN_PASSWORD_LENGTH}
        {...field("password")}
      />
      <FormError error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Add staff member"}
      </Button>
    </form>
  );
}

export function StaffView({ initialStaff, selfId }: { initialStaff: StaffDto[]; selfId: string }) {
  const { data: staff, error } = useQuery({
    queryKey: ["staff"],
    queryFn: () => api<StaffDto[]>("/staff"),
    initialData: initialStaff,
  });
  const save = useSaveStaff();

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Staff</h1>
        <CreateDialog title="New staff member">
          {(close) => <NewStaffForm onSaved={close} />}
        </CreateDialog>
      </div>
      <FormError error={error ?? save.error} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Access</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {staff.map((person) => (
            <TableRow key={person.id}>
              <TableCell className="font-medium">{person.name}</TableCell>
              <TableCell>{person.email}</TableCell>
              <TableCell>{ROLE_LABELS[person.role]}</TableCell>
              <TableCell>
                {person.id === selfId ? (
                  <span className="text-muted-foreground">You</span>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={save.isPending}
                    onClick={() =>
                      save.mutate({ id: person.id, body: { isActive: !person.isActive } })
                    }
                  >
                    {person.isActive ? "Deactivate" : "Reactivate"}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
