"use client";

import { useQuery } from "@tanstack/react-query";
import { KanbanSquare, Plus, X } from "lucide-react";
import { useSearchParams } from "next/navigation";

import { TaskKanban } from "@/components/board/lazy";
import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { CheckField, FormError, SelectField } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ProjectHeading } from "@/components/projects/project-heading";
import { ProjectMark } from "@/components/projects/project-mark";
import { ClientStatusBadge, ProjectStateBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import {
  type ProjectDto,
  STAGE_LABELS,
  STATE_LABELS,
  type TaskBoardDto,
  type TaskProjectDto,
} from "@/lib/domain";
import { DEPARTMENT_LABELS, DEPARTMENTS, type StaffRole } from "@/lib/roles";
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS } from "@/lib/task-board";

import { TaskForm } from "./task-form";

/** What anyone on the project may know about it. Holds no money, client or health details. */
function AboutProject({ project }: { project: TaskProjectDto }) {
  const date = (value: string | null) => (value ? formatDate(value) : "Not set");
  const facts = [
    ["State", STATE_LABELS[project.state]],
    ["Stage", STAGE_LABELS[project.stage]],
    ["Project Manager", project.pmName ?? "Not assigned"],
    [
      project.amNames.length > 1 ? "Account Managers" : "Account Manager",
      project.amNames.join(", ") || "Not assigned",
    ],
    ["Start date", date(project.startDate)],
    ["End date", date(project.endDate)],
    ["Estimated hours", project.estimatedHours === null ? "Not set" : String(project.estimatedHours)],
  ];
  return (
    <Section title="About this project">
      {project.description && (
        <p className="max-w-3xl wrap-anywhere whitespace-pre-wrap">{project.description}</p>
      )}
      {project.tags.length > 0 && (
        <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
          {project.tags.map((tag) => (
            <li key={tag}>
              <Badge variant="secondary">{tag}</Badge>
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-2 gap-x-10 gap-y-3 text-sm sm:flex sm:flex-wrap">
        {facts.map(([term, value]) => (
          <div key={term} className="min-w-0">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      {project.clientWork.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="font-heading font-semibold">Client work</h3>
          <ul className="max-w-3xl divide-y text-sm">
            {project.clientWork.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                <span className="wrap-anywhere">{d.title}</span>
                <span className="flex flex-wrap items-center gap-3">
                  <ClientStatusBadge status={d.status} />
                  <DueDate date={d.dueDate} overdue={d.overdue} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

export function TaskBoardView({
  viewer,
  record,
  initialBoard,
}: {
  viewer: { id: string; role: StaffRole };
  /** The whole project, given to account management only. */
  record: ProjectDto | null;
  initialBoard: TaskBoardDto;
}) {
  const { id } = initialBoard.project;
  const queryKey = ["projects", id, "board"];
  const { data, error } = useQuery({
    queryKey,
    queryFn: () => api<TaskBoardDto>(`/projects/${id}/board`),
    initialData: initialBoard,
  });
  const { project, tasks, people, options } = data;

  // The filters live in the address, so a filtered board survives reload and Back.
  const params = useSearchParams();
  const filters = {
    mine: params.get("mine") ?? "",
    show: params.get("show") ?? "",
    owner: params.get("owner") ?? "",
    department: params.get("department") ?? "",
    priority: params.get("priority") ?? "",
  };
  const field = (name: keyof typeof filters) => ({
    value: filters[name],
    onChange: (value: string) => setAddress({ [name]: value }),
  });

  const involved = (task: (typeof tasks)[number]) => [task.ownerId, ...task.members.map((m) => m.id)];
  const inDepartment = new Set(
    people
      .filter((p) => (p.departments as string[]).includes(filters.department))
      .map((p) => p.id),
  );
  const shown = tasks.filter(
    (task) =>
      (!filters.mine || involved(task).includes(viewer.id)) &&
      (!filters.show || (filters.show === "client") === (task.client !== null)) &&
      (!filters.owner || task.ownerId === filters.owner) &&
      (!filters.department || involved(task).some((person) => inDepartment.has(person))) &&
      (!filters.priority || task.priority === filters.priority),
  );
  const owners = new Map(tasks.map((task) => [task.ownerId, task.ownerName]));
  const hasFilters = Boolean(
    filters.mine || filters.show || filters.owner || filters.department || filters.priority,
  );
  function clearFilters() {
    setAddress({ mine: "", show: "", owner: "", department: "", priority: "" });
  }

  const add = options.canCreate && (
    <FormDialog
      title="Add a task"
      icon={<Plus data-icon="inline-start" aria-hidden="true" />}
      side
    >
      {(close) => (
        <TaskForm projectId={id} selfId={viewer.id} options={options} onSaved={close} />
      )}
    </FormDialog>
  );

  return (
    <div data-wide className="flex min-w-0 flex-col gap-5">
      {record ? (
        <ProjectHeading project={record} actions={add} />
      ) : (
        <PageHeader
          crumbs={[{ label: "My work", href: "/my-work" }, { label: project.bookTitle }]}
          title={project.bookTitle}
          mark={<ProjectMark icon={project.icon} color={project.color} />}
          badges={project.state !== "active" && <ProjectStateBadge state={project.state} />}
          actions={add}
        />
      )}
      <FormError error={error} />
      <h2 className="sr-only">Board</h2>
      <p className="text-sm text-muted-foreground">
        Cards marked Client are work the client hears about. Account management controls moving them
        to Waiting for Feedback or Completed.
      </p>
      <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
        <div className="col-span-2 pb-2 sm:w-fit">
          <CheckField
            label="Only my cards"
            checked={filters.mine === "1"}
            onChange={(checked) => setAddress({ mine: checked ? "1" : "" })}
          />
        </div>
        <div className="col-span-2 sm:w-44">
          <SelectField
            label="Show"
            noneLabel="All cards"
            options={[
              { value: "client", label: "Client work" },
              { value: "internal", label: "Internal work" },
            ]}
            {...field("show")}
          />
        </div>
        <div className="sm:w-52">
          <SelectField
            label="Owned by"
            noneLabel="Anyone"
            options={[...owners]
              .map(([value, label]) => ({ value, label }))
              .toSorted((a, b) => a.label.localeCompare(b.label))}
            {...field("owner")}
          />
        </div>
        <div className="sm:w-52">
          <SelectField
            label="Department"
            noneLabel="Any department"
            options={DEPARTMENTS.map((value) => ({ value, label: DEPARTMENT_LABELS[value] }))}
            {...field("department")}
          />
        </div>
        <div className="col-span-2 sm:w-52">
          <SelectField
            label="With priority"
            noneLabel="Any priority"
            options={TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABELS[value] }))}
            {...field("priority")}
          />
        </div>
        {hasFilters && (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            <X data-icon="inline-start" aria-hidden="true" />
            Clear filters
          </Button>
        )}
      </div>
      {shown.length < tasks.length && (
        <p role="status" className="text-sm text-muted-foreground">
          Showing {shown.length} of {tasks.length} cards.
        </p>
      )}
      {shown.length === 0 ? (
        <Empty className="border bg-card py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <KanbanSquare aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{hasFilters ? "No cards match these filters" : "No cards yet"}</EmptyTitle>
            <EmptyDescription>
              {hasFilters
                ? "Try clearing one or more filters to see all cards on this board."
                : "Add a task to start tracking work on this project."}
            </EmptyDescription>
          </EmptyHeader>
          {hasFilters && (
            <EmptyContent>
              <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <TaskKanban viewer={viewer} queryKey={queryKey} cards={shown} />
      )}
      {!record && <AboutProject project={project} />}
    </div>
  );
}
