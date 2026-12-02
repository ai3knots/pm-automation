"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { Section } from "@/components/layout/section";
import { TaskForm } from "@/components/tasks/task-form";
import { TaskStatusButton } from "@/components/tasks/task-status-button";
import { Button } from "@/components/ui/button";
import { type TaskDto, TASK_STATUS_LABELS } from "@/lib/domain";

export function TasksSection({
  projectId,
  selfId,
  tasks,
}: {
  projectId: string;
  selfId: string;
  tasks: TaskDto[];
}) {
  const [adding, setAdding] = useState(false);
  const open = tasks.filter((t) => t.status === "open");
  const closed = tasks.filter((t) => t.status !== "open");

  return (
    <Section
      title="Tasks"
      description="Internal. Never part of what a client hears."
      actions={
        <Button
          variant="outline"
          size="sm"
          aria-expanded={adding}
          onClick={() => setAdding((was) => !was)}
        >
          {!adding && <Plus data-icon="inline-start" aria-hidden="true" />}
          {adding ? "Close" : "Add a task"}
        </Button>
      }
    >
      {/* Hidden rather than removed, so closing it keeps what was typed. */}
      <div hidden={!adding} className="rounded-lg border bg-background p-3">
        <TaskForm projectId={projectId} selfId={selfId} />
      </div>
      {open.length === 0 ? (
        <p className="text-sm text-muted-foreground">No open tasks.</p>
      ) : (
        <ul className="divide-y">
          {open.map((task) => (
            <li key={task.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold wrap-anywhere">{task.title}</span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <span>{task.assigneeName}</span>
                  <DueDate date={task.dueDate} overdue={task.overdue} />
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <TaskStatusButton taskId={task.id} taskTitle={task.title} to="done" label="Done" />
                <FormDialog title="Edit task" trigger="Edit" variant="ghost" size="sm">
                  {(close) => (
                    <TaskForm projectId={projectId} selfId={selfId} task={task} onSaved={close} />
                  )}
                </FormDialog>
                <TaskStatusButton
                  taskId={task.id}
                  taskTitle={task.title}
                  to="cancelled"
                  label="Cancel task"
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Finished and cancelled ({closed.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {closed.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="wrap-anywhere">{task.title}</span>
                <span className="text-muted-foreground">{TASK_STATUS_LABELS[task.status]}</span>
                <TaskStatusButton taskId={task.id} taskTitle={task.title} to="open" label="Reopen" />
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}
