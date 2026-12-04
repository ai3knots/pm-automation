"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  CheckboxGroup,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { CardOptionsDto, PersonRef, TaskDto } from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS } from "@/lib/task-board";
import { useUnsavedWarning } from "@/lib/unsaved";

/** Ticked boxes are held as one value, so that an unchanged set compares as equal. */
const listed = (ids: string) => ids.split(",").filter(Boolean);

export function TaskForm({
  projectId,
  selfId,
  options,
  task,
  onSaved,
}: {
  projectId: string;
  selfId: string;
  options: CardOptionsDto;
  task?: TaskDto;
  onSaved?: (saved: TaskDto) => void;
}) {
  const queryClient = useQueryClient();
  const addable = new Set(options.members.map((person) => person.id));
  const [initial] = useState({
    title: task?.title ?? "",
    description: task?.description ?? "",
    estimatedHours: String(task?.estimatedHours ?? ""),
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
    deliverableId: task?.deliverableId ?? "",
  });
  const [values, setValues] = useState<Record<keyof typeof initial, string>>(initial);
  useUnsavedWarning(Object.keys(changedFields(values, initial)).length > 0);

  const save = useMutation({
    mutationFn: () => {
      const { memberIds, estimatedHours, startDate, dueDate, deliverableId, ...rest } = task
        ? changedFields(values, initial)
        : values;
      const orNone = (value: string | undefined) =>
        value === undefined ? undefined : value || null;
      const chosen = listed(values.memberIds).filter((id) => id !== values.ownerId);
      const before = listed(initial.memberIds);
      const members = task
        ? memberIds === undefined
          ? {}
          : {
              addMemberIds: chosen.filter((id) => !before.includes(id)),
              removeMemberIds: before.filter((id) => !chosen.includes(id)),
            }
        : { memberIds: chosen };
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
          deliverableId: orNone(deliverableId),
        },
      });
    },
    meta: { success: task ? "Task saved" : "Task added" },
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
        <p className="text-sm text-muted-foreground">
          Everyone on the project can read its cards. Never part of what a client hears.
        </p>
        <TextField label="Task name *" required maxLength={200} {...field("title")} />
        <TextAreaField label="Description" maxLength={4000} {...field("description")} />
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
            {...field("dueDate")}
          />
        </div>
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
        {options.deliverables.length > 0 && (
          <SelectField
            label="Related deliverable"
            noneLabel="None"
            hint="For reference. Completing the card does not change the deliverable."
            options={options.deliverables.map((d) => ({ value: d.id, label: d.title }))}
            {...field("deliverableId")}
          />
        )}
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending} className="self-start">
          {task ? "Save changes" : "Add task"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
