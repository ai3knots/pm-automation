"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ConfirmButton } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { TASK_STAGE_LABELS, type TaskStage } from "@/lib/task-board";

const SAID: Partial<Record<TaskStage, string>> = {
  completed: "Task completed",
  cancelled: "Task cancelled",
  todo: "Task moved to To Do",
};

/** One button that moves a card to a stage. Cancelling asks first. */
export function TaskStageButton({
  taskId,
  to,
  label,
  taskTitle,
}: {
  taskId: string;
  to: TaskStage;
  label: string;
  taskTitle: string;
}) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: () => api(`/tasks/${taskId}`, { method: "PATCH", body: { stage: to } }),
    meta: { success: SAID[to] ?? `Task moved to ${TASK_STAGE_LABELS[to]}` },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["board", "workload"] });
    },
  });
  const button = {
    variant: to === "completed" ? ("outline" as const) : ("ghost" as const),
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
          description={`“${taskTitle}” will be marked cancelled. It stays on record and can be reopened.`}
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
