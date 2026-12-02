"use client";

import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { TaskForm } from "@/components/tasks/task-form";
import { TaskStatusButton } from "@/components/tasks/task-status-button";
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
  const open = tasks.filter((t) => t.status === "open");
  const closed = tasks.filter((t) => t.status !== "open");

  return (
    <section aria-labelledby="tasks-heading" className="grid gap-3">
      <div>
        <h2 id="tasks-heading" className="text-lg font-semibold">
          Tasks
        </h2>
        <p className="text-sm text-muted-foreground">Internal. Never part of what a client hears.</p>
      </div>
      <div className="rounded-lg border p-4">
        <TaskForm projectId={projectId} selfId={selfId} />
      </div>
      {open.length === 0 ? (
        <p className="text-muted-foreground">No open tasks.</p>
      ) : (
        <ul className="grid divide-y">
          {open.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="font-medium">{task.title}</span>
              <span className="text-sm text-muted-foreground">{task.assigneeName}</span>
              <span className="text-sm">
                <DueDate date={task.dueDate} overdue={task.overdue} />
              </span>
              <span className="ml-auto flex items-center gap-2">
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
              </span>
            </li>
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Finished and cancelled ({closed.length})
          </summary>
          <ul className="mt-2 grid gap-2">
            {closed.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center gap-3">
                <span>{task.title}</span>
                <span className="text-muted-foreground">{TASK_STATUS_LABELS[task.status]}</span>
                <TaskStatusButton taskId={task.id} taskTitle={task.title} to="open" label="Reopen" />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
