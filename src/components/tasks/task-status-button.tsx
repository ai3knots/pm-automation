"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ConfirmButton } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import type { TaskStatus } from "@/lib/domain";

const SAID: Record<TaskStatus, string> = {
  done: "Task finished",
  cancelled: "Task cancelled",
  open: "Task reopened",
};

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
    meta: { success: SAID[to] },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const button = {
    variant: to === "done" ? ("outline" as const) : ("ghost" as const),
    size: "sm" as const,
    "aria-label": `${label}: ${taskTitle}`,
    disabled: save.isPending,
  };
  const content = (
    <>
      {save.isPending && <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />}
      {label}
    </>
  );
  return (
    <>
      {to === "cancelled" ? (
        <ConfirmButton
          {...button}
          title="Cancel this task?"
          description={`“${taskTitle}” will be marked cancelled. You can reopen it later.`}
          confirm="Cancel the task"
          onConfirm={() => save.mutate()}
        >
          {content}
        </ConfirmButton>
      ) : (
        <Button {...button} onClick={() => save.mutate()}>
          {content}
        </Button>
      )}
      {save.error && (
        <span role="alert" className="text-sm text-destructive">
          {save.error.message}
        </span>
      )}
    </>
  );
}
