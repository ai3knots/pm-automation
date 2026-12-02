"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { TaskStatus } from "@/lib/domain";

export function TaskStatusButton({
  taskId,
  to,
  label,
  taskTitle,
}: {
  taskId: string;
  to: TaskStatus;
  label: string;
  taskTitle: string;
}) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: () => api(`/tasks/${taskId}`, { method: "PATCH", body: { status: to } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  return (
    <>
      <Button
        variant={to === "done" ? "outline" : "ghost"}
        size="sm"
        aria-label={`${label}: ${taskTitle}`}
        disabled={save.isPending}
        onClick={() => save.mutate()}
      >
        {label}
      </Button>
      {save.error && (
        <span role="alert" className="text-sm text-destructive">
          {save.error.message}
        </span>
      )}
    </>
  );
}
