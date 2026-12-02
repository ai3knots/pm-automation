"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, SelectField, TextField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { StaffDto, TaskDto } from "@/lib/domain";
import { changedFields } from "@/lib/forms";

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

  const save = useMutation({
    mutationFn: () => {
      const { dueDate, ...rest } = task ? changedFields(values, initial) : values;
      return api(task ? `/tasks/${task.id}` : `/projects/${projectId}/tasks`, {
        method: task ? "PATCH" : "POST",
        body: { ...rest, dueDate: dueDate === undefined ? undefined : dueDate || null },
      });
    },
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
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <TextField label="Task" required maxLength={200} {...field("title")} />
      <div className="grid gap-4 sm:grid-cols-2">
        {staff.data && (
          <SelectField
            label="Who does it"
            options={staff.data
              .filter((s) => s.isActive || s.id === task?.assigneeId)
              .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))}
            {...field("assigneeId")}
          />
        )}
        <TextField label="Task due date" type="date" {...field("dueDate")} />
      </div>
      <SensitiveWarning />
      <FormError error={save.error ?? staff.error} />
      <Button type="submit" className="justify-self-start" disabled={save.isPending}>
        {save.isPending ? "Saving…" : task ? "Save changes" : "Add task"}
      </Button>
    </form>
  );
}
