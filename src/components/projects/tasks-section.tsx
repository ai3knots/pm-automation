"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { Section } from "@/components/layout/section";
import { PriorityBadge, TaskStageBadge } from "@/components/status";
import { TaskForm } from "@/components/tasks/task-form";
import { TaskStageButton } from "@/components/tasks/task-stage-button";
import { Button } from "@/components/ui/button";
import type { CardOptionsDto, TaskDto } from "@/lib/domain";
import { isClosedStage } from "@/lib/task-board";

export function TasksSection({
  projectId,
  selfId,
  options,
  tasks,
}: {
  projectId: string;
  selfId: string;
  options: CardOptionsDto;
  tasks: TaskDto[];
}) {
  const [adding, setAdding] = useState(false);
  const open = tasks.filter((t) => !isClosedStage(t.stage));
  const closed = tasks.filter((t) => isClosedStage(t.stage));

  return (
    <Section
      title="Internal tasks"
      description="Never part of what a client hears."
      actions={
        <>
          <Button asChild variant="ghost" size="sm">
            <Link href={`/projects/${projectId}/tasks`}>Open the board</Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-expanded={adding}
            onClick={() => setAdding((was) => !was)}
          >
            {!adding && <Plus data-icon="inline-start" aria-hidden="true" />}
            {adding ? "Close" : "Add a task"}
          </Button>
        </>
      }
    >
      {/* Hidden rather than removed, so closing it keeps what was typed. */}
      <div hidden={!adding} className="rounded-lg border bg-background p-3">
        <TaskForm projectId={projectId} selfId={selfId} options={options} clientWork={false} />
      </div>
      {open.length === 0 ? (
        <p className="text-sm text-muted-foreground">No open tasks.</p>
      ) : (
        <ul className="divide-y">
          {open.map((task) => (
            <li key={task.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-col gap-0.5">
                <Link
                  href={`/projects/${projectId}/tasks/${task.id}`}
                  className="font-semibold wrap-anywhere hover:underline"
                >
                  {task.title}
                </Link>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <span>{task.ownerName}</span>
                  <DueDate date={task.dueDate} overdue={task.overdue} />
                </span>
                <span className="mt-1 flex flex-wrap gap-1.5">
                  <TaskStageBadge stage={task.stage} />
                  <PriorityBadge priority={task.priority} />
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <TaskStageButton
                  taskId={task.id}
                  taskTitle={task.title}
                  to="completed"
                  label="Complete"
                />
                <FormDialog title="Edit task" trigger="Edit" variant="ghost" size="sm" side>
                  {(close) => (
                    <TaskForm
                      projectId={projectId}
                      selfId={selfId}
                      options={options}
                      task={task}
                      onSaved={close}
                    />
                  )}
                </FormDialog>
                <TaskStageButton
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
            Completed and cancelled ({closed.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {closed.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="wrap-anywhere">{task.title}</span>
                <TaskStageBadge stage={task.stage} />
                <TaskStageButton taskId={task.id} taskTitle={task.title} to="todo" label="Reopen" />
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}
