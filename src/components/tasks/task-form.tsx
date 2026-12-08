"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  CheckboxGroup,
  CheckField,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import {
  type CardOptionsDto,
  DELIVERABLE_TYPE_LABELS,
  DELIVERABLE_TYPES,
  type DeliverableType,
  type PersonRef,
  type TaskDto,
} from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import type { PlanDto } from "@/lib/intake-types";
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS } from "@/lib/task-board";
import { useUnsavedWarning } from "@/lib/unsaved";

/** Ticked boxes are held as one value, so that an unchanged set compares as equal. */
const listed = (ids: string) => ids.split(",").filter(Boolean);

/** The name a type gives by itself. Other work has to be named. */
const nameFor = (type: string) =>
  type && type !== "other" ? DELIVERABLE_TYPE_LABELS[type as DeliverableType] : "";

export function TaskForm({
  projectId,
  selfId,
  options,
  task,
  clientWork,
  onSaved,
}: {
  projectId: string;
  selfId: string;
  options: CardOptionsDto;
  task?: TaskDto;
  /** For a new card, where the kind is already settled. Left out, the form asks. */
  clientWork?: boolean;
  onSaved?: (saved: TaskDto) => void;
}) {
  const queryClient = useQueryClient();
  const addable = new Set(options.members.map((person) => person.id));
  const [initial] = useState({
    title: task?.title ?? "",
    description: task?.description ?? "",
    estimatedHours: String(task?.estimatedHours ?? (clientWork ? 1 : "")),
    priority: task?.priority ?? "medium",
    startDate: task?.startDate ?? "",
    dueDate: task?.dueDate ?? "",
    ownerId: task?.ownerId ?? selfId,
    // Only the people this person may add or remove. Others on the card stay as they are.
    memberIds: (task?.members ?? [])
      .map((person) => person.id)
      .filter((id) => addable.has(id))
      .sort()
      .join(","),
    relatedTaskId: task?.relatedTaskId ?? "",
    clientType: task?.client?.type ?? "",
    clientNextStep: task?.client?.told?.nextStep ?? "",
    planId: task?.client?.told?.planId ?? "",
  });
  const [values, setValues] = useState<Record<keyof typeof initial, string>>(initial);
  const [chosen, setChosen] = useState(Boolean(clientWork));
  const client = task ? task.client !== null : chosen;
  useUnsavedWarning(Object.keys(changedFields(values, initial)).length > 0);

  // Only needed where there is more than one purchase to choose between.
  const plans = useQuery({
    queryKey: ["projects", projectId, "plans"],
    queryFn: () => api<PlanDto[]>(`/projects/${projectId}/plans`),
    enabled: client,
  });
  const current = plans.data?.filter(
    (plan) => plan.status !== "cancelled" || plan.id === initial.planId,
  );

  const save = useMutation({
    mutationFn: () => {
      const {
        memberIds,
        estimatedHours,
        startDate,
        dueDate,
        relatedTaskId,
        clientType,
        clientNextStep,
        planId,
        ...rest
      }: Partial<typeof values> = task ? changedFields(values, initial) : values;
      const orNone = (value: string | undefined) =>
        value === undefined ? undefined : value || null;
      const picked = listed(values.memberIds).filter((id) => id !== values.ownerId);
      const before = listed(initial.memberIds);
      const members = task
        ? memberIds === undefined
          ? {}
          : {
              addMemberIds: picked.filter((id) => !before.includes(id)),
              removeMemberIds: before.filter((id) => !picked.includes(id)),
            }
        : { memberIds: picked };
      return api<TaskDto>(task ? `/tasks/${task.id}` : `/projects/${projectId}/tasks`, {
        method: task ? "PATCH" : "POST",
        body: {
          ...rest,
          ...members,
          estimatedHours:
            estimatedHours === undefined || estimatedHours === ""
              ? undefined
              : Number(estimatedHours),
          startDate: orNone(startDate),
          dueDate: orNone(dueDate),
          ...(client
            ? { clientType, clientNextStep, planId: orNone(planId) }
            : { relatedTaskId: orNone(relatedTaskId) }),
        },
      });
    },
    meta: { success: task ? "Task saved" : client ? "Client work added" : "Task added" },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      if (!task) setValues(initial);
      onSaved?.(saved);
    },
  });

  const field = (name: keyof typeof values) => ({
    value: values[name],
    onChange: (value: string) => {
      save.reset();
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  /** A name that only said the old type follows the new one. */
  function chooseType(type: string) {
    save.reset();
    setValues((was) => ({
      ...was,
      clientType: type,
      title: was.title === "" || was.title === nameFor(was.clientType) ? nameFor(type) : was.title,
    }));
  }

  /** The choices, plus whoever or whatever is already recorded. */
  const including = (choices: PersonRef[], current: PersonRef | null) =>
    current && !choices.some((c) => c.id === current.id) ? [...choices, current] : choices;
  const owners = including(
    options.owners,
    task ? { id: task.ownerId, name: task.ownerName } : null,
  );
  const members = options.members.filter((person) => person.id !== values.ownerId);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <SensitiveWarning />
        {!task && clientWork === undefined && options.canAddClientWork && (
          <CheckField
            label="Client-facing: the client hears about it and approves it"
            checked={chosen}
            onChange={(next) => {
              save.reset();
              setChosen(next);
              if (next && !values.estimatedHours) {
                setValues((was) => ({ ...was, estimatedHours: "1" }));
              }
            }}
          />
        )}
        <p className="text-sm text-muted-foreground">
          {client
            ? "The name, end date and client next step may be told to the client. The description is for staff."
            : "Everyone on the project can read its cards. Never part of what a client hears."}
        </p>
        {client && (
          <SelectField
            label="Type of client work *"
            placeholder="Choose a type"
            options={DELIVERABLE_TYPES.map((value) => ({
              value,
              label: DELIVERABLE_TYPE_LABELS[value],
            }))}
            value={values.clientType}
            onChange={chooseType}
          />
        )}
        <TextField
          label={client ? "Name the client hears *" : "Task name *"}
          required
          maxLength={200}
          {...field("title")}
        />
        {client && (
          <TextField
            label="Client next step (may be told to the client)"
            maxLength={200}
            {...field("clientNextStep")}
          />
        )}
        <TextAreaField
          label={client ? "Description (staff only)" : "Description"}
          maxLength={4000}
          {...field("description")}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Estimated hours *"
            type="number"
            inputMode="decimal"
            required
            min={0.25}
            max={9999}
            step={0.25}
            {...field("estimatedHours")}
          />
          <SelectField
            label="Priority *"
            options={TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABELS[value] }))}
            {...field("priority")}
          />
          <TextField label="Start date" type="date" {...field("startDate")} />
          <TextField
            label="End date"
            type="date"
            min={values.startDate || undefined}
            hint={client ? "Blank means not confirmed." : undefined}
            {...field("dueDate")}
          />
        </div>
        {client && current && current.length > 0 && (
          <SelectField
            label="Covered by purchase (sets the revision allowance)"
            noneLabel="Work it out from the project"
            options={current.map((plan) => ({ value: plan.id, label: plan.name }))}
            {...field("planId")}
          />
        )}
        <SelectField
          label="Owner"
          options={owners.map((person) => ({ value: person.id, label: person.name }))}
          {...field("ownerId")}
        />
        {members.length > 0 && (
          <CheckboxGroup
            label="Task members"
            hint="Anyone added who is not yet on the project joins it."
            options={members.map((person) => ({ value: person.id, label: person.name }))}
            value={listed(values.memberIds)}
            onChange={(ids) => field("memberIds").onChange(ids.toSorted().join(","))}
          />
        )}
        {!client && options.clientTasks.length > 0 && (
          <SelectField
            label="Part of"
            noneLabel="Nothing"
            hint="For reference. Completing this card does not change the client work."
            options={options.clientTasks.map((t) => ({ value: t.id, label: t.title }))}
            {...field("relatedTaskId")}
          />
        )}
        <FormError error={save.error ?? plans.error} />
        <SubmitButton pending={save.isPending} className="self-start">
          {task ? "Save changes" : client ? "Add client work" : "Add task"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
