"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SelectField, SubmitButton, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { StaffDto, TaskDto } from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import { useUnsavedWarning } from "@/lib/unsaved";

export function TaskForm({
  projectId,
  selfId,
  task,
  onSaved,
}: {
  projectId: string;
  selfId: string;
  task?: TaskDto;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const staff = useQuery({ queryKey: ["staff"], queryFn: () => api<StaffDto[]>("/staff") });
  const [initial] = useState({
    title: task?.title ?? "",
    assigneeId: task?.assigneeId ?? selfId,
    dueDate: task?.dueDate ?? "",
  });
  const [values, setValues] = useState(initial);
  useUnsavedWarning(Object.keys(changedFields(values, initial)).length > 0);

  const save = useMutation({
    mutationFn: () => {
      const { dueDate, ...rest } = task ? changedFields(values, initial) : values;
      return api(task ? `/tasks/${task.id}` : `/projects/${projectId}/tasks`, {
        method: task ? "PATCH" : "POST",
        body: { ...rest, dueDate: dueDate === undefined ? undefined : dueDate || null },
      });
    },
    meta: { success: task ? "Task saved" : "Task added" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      if (!task) setValues(initial);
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
        <TextField label="Task" required maxLength={200} {...field("title")} />
        {staff.data ? (
          <SelectField
            label="Who does it"
            options={staff.data
              .filter((s) => s.isActive || s.id === task?.assigneeId)
              .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))}
            {...field("assigneeId")}
          />
        ) : (
          !staff.error && <Skeleton className="h-14" />
        )}
        <TextField label="Task due date" type="date" {...field("dueDate")} />
        <FormError error={save.error ?? staff.error} />
        <SubmitButton pending={save.isPending} className="self-start">
          {task ? "Save changes" : "Add task"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
