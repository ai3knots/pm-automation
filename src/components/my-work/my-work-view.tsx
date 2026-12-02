"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { FormError } from "@/components/form-fields";
import { NextSteps } from "@/components/next-steps";
import { TaskStatusButton } from "@/components/tasks/task-status-button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { WaitingOn } from "@/components/waiting-on";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import {
  deliverableTitle,
  describeRounds,
  type MyWorkDto,
  REVIEW_STATE_LABELS,
  STAGE_LABELS,
  STATE_LABELS,
} from "@/lib/domain";

function ProjectLink({ id, title }: { id: string; title: string }) {
  return (
    <Link className="font-medium hover:underline" href={`/projects/${id}`}>
      {title}
    </Link>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function MyWorkView({ initialWork }: { initialWork: MyWorkDto }) {
  const { data, error } = useQuery({
    queryKey: ["projects", "my-work"],
    queryFn: () => api<MyWorkDto>("/my-work"),
    initialData: initialWork,
  });
  const { overAllowance, reviews, attention, projects, tasks, today } = data;
  const overdue = attention.filter((item) => item.overdue).length;

  return (
    <div className="grid gap-8">
      <div>
        <h1 className="text-2xl font-semibold">My work</h1>
        <p className="text-muted-foreground">
          {formatDate(today)} · {overdue} overdue · {attention.length - overdue} due today
        </p>
        <FormError error={error} />
      </div>

      <Section title="Needs attention">
        {attention.length === 0 ? (
          <p className="text-muted-foreground">Nothing is overdue or due today.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>What</TableHead>
                <TableHead>Project</TableHead>
                <TableHead>Who has it</TableHead>
                <TableHead>Due</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {attention.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="whitespace-normal">
                    <Badge variant="secondary" className="mr-2">
                      {item.kind === "task" ? "Task" : "Deliverable"}
                    </Badge>
                    {item.title}
                  </TableCell>
                  <TableCell>
                    <ProjectLink id={item.projectId} title={item.bookTitle} />
                  </TableCell>
                  <TableCell>{item.who ?? "No one assigned"}</TableCell>
                  <TableCell>
                    <DueDate
                      date={item.dueDate}
                      overdue={item.overdue}
                      dueToday={item.dueDate === today}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title="Reviews">
        {reviews.length === 0 ? (
          <p className="text-muted-foreground">Nothing is waiting for your review.</p>
        ) : (
          <ul className="grid divide-y">
            {reviews.map((item) => (
              <li key={item.deliverableId} className="flex flex-wrap items-center gap-3 py-2">
                <Badge variant={item.state === "awaiting_review" ? "default" : "secondary"}>
                  {REVIEW_STATE_LABELS[item.state]}
                </Badge>
                <Link
                  className="font-medium hover:underline"
                  href={`/projects/${item.projectId}/deliverables/${item.deliverableId}`}
                >
                  {item.title}
                </Link>
                <span className="text-sm">
                  <ProjectLink id={item.projectId} title={item.bookTitle} />
                </span>
                <span className="text-sm">
                  <DueDate
                    date={item.dueDate}
                    overdue={item.dueDate !== null && item.dueDate < today}
                    dueToday={item.dueDate === today}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {overAllowance.length > 0 && (
        <Section title="Over the revision allowance">
          <ul className="grid divide-y">
            {overAllowance.map((item) => (
              <li key={item.deliverableId} className="flex flex-wrap items-center gap-3 py-2">
                <Badge variant="destructive">{describeRounds(item.rounds)}</Badge>
                <Link
                  className="font-medium hover:underline"
                  href={`/projects/${item.projectId}/deliverables/${item.deliverableId}`}
                >
                  {item.title}
                </Link>
                <span className="text-sm">
                  <ProjectLink id={item.projectId} title={item.bookTitle} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="My tasks">
        {tasks.length === 0 ? (
          <p className="text-muted-foreground">
            No open tasks. Add them from a project&apos;s page.
          </p>
        ) : (
          <ul className="grid divide-y">
            {tasks.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center gap-3 py-2">
                <span>{task.title}</span>
                <span className="text-sm">
                  <ProjectLink id={task.projectId} title={task.bookTitle} />
                </span>
                <span className="text-sm">
                  <DueDate
                    date={task.dueDate}
                    overdue={task.overdue}
                    dueToday={task.dueDate === today}
                  />
                </span>
                <span className="ml-auto">
                  <TaskStatusButton taskId={task.id} taskTitle={task.title} to="done" label="Done" />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="My projects">
        {projects.length === 0 ? (
          <p className="text-muted-foreground">
            No active projects are assigned to you.{" "}
            <Link className="underline" href="/projects">
              See all projects
            </Link>
            .
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Project</TableHead>
                <TableHead>Current bottleneck</TableHead>
                <TableHead>Waiting on</TableHead>
                <TableHead>Due</TableHead>
                <TableHead>Next step</TableHead>
                <TableHead>Open tasks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map(({ project, bottleneck, otherBlockers, openTasks }) => (
                <TableRow key={project.id}>
                  <TableCell>
                    <span className="grid">
                      <ProjectLink id={project.id} title={project.bookTitle} />
                      <span className="text-xs text-muted-foreground">
                        {project.clientName} · {STAGE_LABELS[project.stage]}
                        {project.state !== "active" && ` · ${STATE_LABELS[project.state]}`}
                      </span>
                    </span>
                  </TableCell>
                  {bottleneck ? (
                    <>
                      <TableCell>
                        <span className="grid">
                          <span>{deliverableTitle(bottleneck)}</span>
                          {otherBlockers > 0 && (
                            <span className="text-xs text-muted-foreground">
                              +{otherBlockers} more
                            </span>
                          )}
                        </span>
                      </TableCell>
                      <TableCell>
                        <WaitingOn item={bottleneck} />
                      </TableCell>
                      <TableCell>
                        <DueDate
                          date={bottleneck.dueDate}
                          overdue={bottleneck.overdue}
                          dueToday={bottleneck.dueDate === today}
                        />
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <NextSteps
                          client={bottleneck.clientNextStep}
                          internal={bottleneck.internalNextStep}
                        />
                      </TableCell>
                    </>
                  ) : (
                    <TableCell colSpan={4} className="text-muted-foreground">
                      No deliverable is waiting on anyone
                    </TableCell>
                  )}
                  <TableCell>{openTasks}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  );
}
