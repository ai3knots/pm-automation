"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleSlash, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import { FormError, SelectField, SubmitButton, TextField } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import { MIN_PASSWORD_LENGTH, ROLE_LABELS, STAFF_ROLES, type StaffDto } from "@/lib/domain";

const roleOptions = STAFF_ROLES.map((value) => ({ value, label: ROLE_LABELS[value] }));

type Change = { id?: string; body: object; said: string };

function useSaveStaff(onSaved?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: Change) =>
      api<StaffDto>(id ? `/staff/${id}` : "/staff", { method: id ? "PATCH" : "POST", body }),
    onSuccess: async (_saved, { said }) => {
      toast.success(said);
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
    onChange: (value: string) => {
      save.reset();
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ body: values, said: "Staff member added" });
      }}
    >
      <FieldGroup className="gap-4">
        <TextField label="Name" required {...field("name")} />
        <TextField label="Email" type="email" required {...field("email")} />
        <SelectField label="Role" options={roleOptions} {...field("role")} />
        <TextField
          label={`Temporary password (${MIN_PASSWORD_LENGTH}+ characters)`}
          hint="Pass it on privately. They can change it under their account."
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          {...field("password")}
        />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Add staff member</SubmitButton>
      </FieldGroup>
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
  const setActive = (person: StaffDto, isActive: boolean) =>
    save.mutate({
      id: person.id,
      body: { isActive },
      said: `${person.name} ${isActive ? "reactivated" : "deactivated"}`,
    });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Staff"
        description="Who can sign in, and as what."
        actions={
          <FormDialog
            title="New staff member"
            icon={<Plus data-icon="inline-start" aria-hidden="true" />}
          >
            {(close) => <NewStaffForm onSaved={close} />}
          </FormDialog>
        }
      />
      <FormError error={error ?? save.error} />
      <ul aria-label="Staff" className="divide-y overflow-hidden rounded-xl border bg-card">
        {staff.map((person) => (
          <li
            key={person.id}
            className="grid items-center gap-x-6 gap-y-2 p-4 text-sm md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto_minmax(7.5rem,auto)]"
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-heading text-base font-semibold wrap-anywhere">{person.name}</span>
              <span className="break-all text-muted-foreground">{person.email}</span>
            </span>
            <span>{ROLE_LABELS[person.role]}</span>
            <span>
              {person.isActive ? (
                <ToneBadge tone="done" icon={CircleCheck}>
                  Active
                </ToneBadge>
              ) : (
                <ToneBadge tone="idle" icon={CircleSlash}>
                  Deactivated
                </ToneBadge>
              )}
            </span>
            <span className="md:justify-self-end">
              {person.id === selfId ? (
                <span className="text-muted-foreground">This is you</span>
              ) : person.isActive ? (
                <ConfirmButton
                  variant="outline"
                  size="sm"
                  disabled={save.isPending}
                  aria-label={`Deactivate ${person.name}`}
                  title={`Deactivate ${person.name}?`}
                  description="They are signed out everywhere and cannot sign in until reactivated. Their work and history stay."
                  confirm="Deactivate"
                  onConfirm={() => setActive(person, false)}
                >
                  Deactivate
                </ConfirmButton>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={save.isPending}
                  aria-label={`Reactivate ${person.name}`}
                  onClick={() => setActive(person, true)}
                >
                  Reactivate
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
