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
import { MIN_PASSWORD_LENGTH, type StaffRecordDto } from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import {
  type Department,
  DEPARTMENT_LABELS,
  DEPARTMENTS,
  departmentsLedBy,
  headRolesFor,
  needsDepartment,
  ROLE_LABELS,
  STAFF_ROLES,
  type StaffRole,
} from "@/lib/roles";

const roleOptions = STAFF_ROLES.map((value) => ({ value, label: ROLE_LABELS[value] }));
const departmentOptions = DEPARTMENTS.map((value) => ({ value, label: DEPARTMENT_LABELS[value] }));

type Place = { role: string; department: string; reportsToId: string };

/** The people who can be head to someone in this role and department. */
function headsFor(staff: StaffRecordDto[], place: Place, current?: string | null) {
  if (!place.role) return [];
  const roles = headRolesFor(place.role as StaffRole, (place.department || null) as Department | null);
  return staff
    .filter((s) => roles.includes(s.role) && (s.isActive || s.id === current))
    .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }));
}

/** The role, and the department and head that go with it. */
function PlaceFields({
  staff,
  values,
  field,
  currentHead,
}: {
  staff: StaffRecordDto[];
  values: Place;
  field: (name: keyof Place) => { value: string; onChange: (value: string) => void };
  currentHead?: string | null;
}) {
  const role = values.role as StaffRole;
  const heads = headsFor(staff, values, currentHead);
  const takesHead =
    values.role !== "" &&
    headRolesFor(role, (values.department || null) as Department | null).length > 0;
  return (
    <>
      <SelectField label="Role" placeholder="Choose a role" options={roleOptions} {...field("role")} />
      {values.role !== "" && needsDepartment(role) && (
        <SelectField
          label="Department"
          placeholder="Choose a department"
          options={departmentOptions}
          {...field("department")}
        />
      )}
      {takesHead && (
        <SelectField
          label="Reports to"
          noneLabel="Not set"
          hint={heads.length === 0 ? "No active head covers this yet." : undefined}
          options={heads}
          {...field("reportsToId")}
          value={heads.some((h) => h.value === values.reportsToId) ? values.reportsToId : ""}
        />
      )}
    </>
  );
}

/** What to send: only what fits the role chosen. */
function placeBody(staff: StaffRecordDto[], values: Place, current?: string | null) {
  const fits = headsFor(staff, values, current).some((h) => h.value === values.reportsToId);
  return {
    role: values.role || undefined,
    department: needsDepartment(values.role as StaffRole) ? values.department || null : null,
    reportsToId: fits ? values.reportsToId : null,
  };
}

/** "Employee, Editing", or for a head the departments they lead. */
function describePlace(person: StaffRecordDto) {
  const departments = person.department ? [person.department] : departmentsLedBy(person.role);
  return departments.map((d) => DEPARTMENT_LABELS[d]).join(", ");
}

type Change = { id?: string; body: object; said: string };

function useSaveStaff(onSaved?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: Change) =>
      api<StaffRecordDto>(id ? `/staff/${id}` : "/staff", { method: id ? "PATCH" : "POST", body }),
    onSuccess: async (_saved, { said }) => {
      toast.success(said);
      await queryClient.invalidateQueries({ queryKey: ["staff"] });
      onSaved?.();
    },
  });
}

function NewStaffForm({ staff, onSaved }: { staff: StaffRecordDto[]; onSaved: () => void }) {
  const [values, setValues] = useState({
    name: "",
    email: "",
    role: "",
    department: "",
    reportsToId: "",
    password: "",
  });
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
        save.mutate({
          body: { ...values, ...placeBody(staff, values) },
          said: "Staff member added",
        });
      }}
    >
      <FieldGroup className="gap-4">
        <TextField label="Name" required {...field("name")} />
        <TextField label="Email" type="email" required {...field("email")} />
        <PlaceFields staff={staff} values={values} field={field} />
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

function EditStaffForm({
  staff,
  person,
  onSaved,
}: {
  staff: StaffRecordDto[];
  person: StaffRecordDto;
  onSaved: () => void;
}) {
  const [initial] = useState({
    name: person.name,
    role: person.role as string,
    department: person.department ?? "",
    reportsToId: person.reportsToId ?? "",
  });
  const [values, setValues] = useState(initial);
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
        const body = changedFields(
          { name: values.name, ...placeBody(staff, values, person.reportsToId) },
          {
            name: initial.name,
            role: initial.role,
            department: person.department,
            reportsToId: person.reportsToId,
          },
        );
        save.mutate({ id: person.id, body, said: "Staff member saved" });
      }}
    >
      <FieldGroup className="gap-4">
        <TextField label="Name" required {...field("name")} />
        <PlaceFields staff={staff} values={values} field={field} currentHead={person.reportsToId} />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Save changes</SubmitButton>
      </FieldGroup>
    </form>
  );
}

export function StaffView({ initialStaff, selfId }: { initialStaff: StaffRecordDto[]; selfId: string }) {
  const { data: staff, error } = useQuery({
    queryKey: ["staff"],
    queryFn: () => api<StaffRecordDto[]>("/staff"),
    initialData: initialStaff,
  });
  const save = useSaveStaff();
  const nameOf = (id: string) => staff.find((s) => s.id === id)?.name;
  const setActive = (person: StaffRecordDto, isActive: boolean) =>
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
            {(close) => <NewStaffForm staff={staff} onSaved={close} />}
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
            <span className="flex min-w-0 flex-col">
              <span>{ROLE_LABELS[person.role]}</span>
              {describePlace(person) && (
                <span className="text-muted-foreground">{describePlace(person)}</span>
              )}
              {person.reportsToId && (
                <span className="text-muted-foreground wrap-anywhere">
                  Reports to {nameOf(person.reportsToId)}
                </span>
              )}
            </span>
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
            <span className="flex flex-wrap items-center gap-2 md:justify-self-end">
              {person.id !== selfId && (
                <FormDialog
                  title={`Edit ${person.name}`}
                  trigger="Edit"
                  triggerLabel={`Edit ${person.name}`}
                  variant="outline"
                  size="sm"
                >
                  {(close) => <EditStaffForm staff={staff} person={person} onSaved={close} />}
                </FormDialog>
              )}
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
