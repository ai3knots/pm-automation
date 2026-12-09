"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { AttachmentsSection } from "@/components/attachments/attachments-section";
import { AttachButton } from "@/components/attachments/upload";
import { type CardForm, FORM_TITLES, MoveForm } from "@/components/board/move-form";
import { CommentsSection } from "@/components/comments/comments-section";
import { DueDate } from "@/components/due-date";
import { FormDialog, FormPanel } from "@/components/form-dialog";
import { FormError, SelectField } from "@/components/form-fields";
import { type Crumb, PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ClientStatusBadge, PriorityBadge, TaskStageBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ClientPanel, type ClientPanelData } from "@/components/versions/client-panel";
import { api } from "@/lib/api";
import { clientMove, clientViewer } from "@/lib/client-task";
import { formatDate, formatDateTime } from "@/lib/dates";
import { type CardPageDto, CLIENT_WORK_TYPE_LABELS } from "@/lib/domain";
import { managesAccounts, type StaffRole } from "@/lib/roles";
import {
  canChangeMembers,
  canEditCard,
  moveRefusal,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STAGE_LABELS,
  TASK_STAGES,
  type TaskPriority,
  type TaskStage,
} from "@/lib/task-board";

import { CardMembersForm } from "./card-members";
import { ClientBadges } from "./client-badges";
import { PeopleStack } from "./people";
import { TaskForm } from "./task-form";

/** How much activity shows before asking for the rest. */
const RECENT = 5;

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="wrap-anywhere">{children}</dd>
    </div>
  );
}

function Activity({ card }: { card: CardPageDto }) {
  const [all, setAll] = useState(false);
  const shown = all ? card.activity : card.activity.slice(0, RECENT);
  return (
    <Section title="Activity" description={`Times are shown in ${card.timeZone}.`}>
      {card.activity.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has been recorded on this card yet.</p>
      ) : (
        <ol className="divide-y text-sm">
          {shown.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
              <span className="text-xs text-muted-foreground">
                {entry.who}, <span className="tabular-nums">{formatDateTime(entry.at, card.timeZone)}</span>
              </span>
              <span className="wrap-anywhere whitespace-pre-wrap">{entry.summary}</span>
            </li>
          ))}
        </ol>
      )}
      {card.activity.length > RECENT && (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll((was) => !was)}>
          {all ? "View less" : `View more (${card.activity.length - RECENT})`}
        </Button>
      )}
    </Section>
  );
}

export function CardView({
  viewer,
  seesProject,
  initialCard,
  clientPanel,
}: {
  viewer: { id: string; role: StaffRole };
  /** Whether this person may open the project's own pages, not just its board. */
  seesProject: boolean;
  initialCard: CardPageDto;
  /** For client work, and only for account management. */
  clientPanel: ClientPanelData | null;
}) {
  const queryClient = useQueryClient();
  const { id } = initialCard.task;
  const projectId = initialCard.project.id;
  const { data, error } = useQuery({
    queryKey: ["projects", projectId, "cards", id],
    queryFn: () => api<CardPageDto>(`/tasks/${id}`),
    initialData: initialCard,
  });
  const { task, project, partOf, options } = data;
  const [form, setForm] = useState<CardForm | null>(null);

  const change = useMutation({
    mutationFn: (values: { stage?: TaskStage; priority?: TaskPriority }) =>
      api(`/tasks/${id}`, { method: "PATCH", body: values }),
    meta: { success: "Card saved" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  // Client work moves by its own rules, and some moves need something recorded.
  const moveTo = (to: TaskStage) =>
    task.client &&
    clientMove(
      { stage: task.stage, ...task.client },
      clientViewer(viewer, { ...task, client: task.client }),
      to,
    );
  const allowed = (to: TaskStage) => {
    const client = moveTo(to);
    return client ? client.kind !== "refused" : moveRefusal(viewer, task, to) === null;
  };
  function go(to: TaskStage) {
    const client = moveTo(to);
    if (client?.kind === "form") setForm(client.form);
    else change.mutate({ stage: to });
  }

  const done = task.stage === "completed";
  const toggleTo: TaskStage = done ? "todo" : "completed";
  // Client work is completed by recording the client's approval, and nothing else.
  const approval = task.client !== null && moveTo("completed")?.kind === "form";
  const canToggle = !task.client && task.stage !== "cancelled" && allowed(toggleTo);
  const stages = TASK_STAGES.filter((s) => s === task.stage || allowed(s));
  const editable = canEditCard(viewer, task);
  const editsDetails = task.client ? managesAccounts(viewer.role) : editable;
  const memberChoices = options.members.filter((person) => person.id !== task.ownerId);
  const board = `/projects/${project.id}/tasks`;
  const crumbs: Crumb[] = [
    ...(seesProject
      ? [
          { label: "Projects", href: "/projects" },
          { label: project.bookTitle, href: `/projects/${project.id}` },
          { label: "Tasks", href: board },
        ]
      : [
          { label: "My work", href: "/my-work" },
          { label: project.bookTitle, href: board },
        ]),
    { label: task.title },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={crumbs}
        title={task.title}
        badges={
          <>
            <TaskStageBadge stage={task.stage} />
            <ClientBadges card={task} />
            {task.fromCall && <Badge variant="secondary">Voice agent</Badge>}
          </>
        }
        actions={
          approval ? (
            <Button variant="outline" onClick={() => setForm("client_approve")}>
              <CircleCheck data-icon="inline-start" aria-hidden="true" />
              Record client approval
            </Button>
          ) : canToggle && (
            <Button
              variant={done ? "default" : "outline"}
              aria-pressed={done}
              disabled={change.isPending}
              onClick={() => change.mutate({ stage: toggleTo })}
            >
              {change.isPending ? (
                <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
              ) : (
                <CircleCheck data-icon="inline-start" aria-hidden="true" />
              )}
              {done ? "Completed" : "Mark complete"}
            </Button>
          )
        }
      />
      <FormError error={error ?? change.error} />

      <div className="flex flex-wrap items-end gap-x-8 gap-y-4 rounded-xl border bg-card p-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">People</span>
          <div className="flex min-h-9 items-center gap-2">
            <PeopleStack owner={{ id: task.ownerId, name: task.ownerName }} members={task.members} />
            {canChangeMembers(viewer, task) && memberChoices.length > 0 && (
              <FormDialog
                title="Task members"
                trigger="Add"
                triggerLabel="Add or remove members"
                variant="outline"
                size="sm"
                icon={<Plus data-icon="inline-start" aria-hidden="true" />}
              >
                {(close) => (
                  <CardMembersForm task={task} choices={memberChoices} onSaved={close} />
                )}
              </FormDialog>
            )}
          </div>
        </div>
        <div className="w-full sm:w-40">
          {editable ? (
            <SelectField
              label="Priority"
              disabled={change.isPending}
              options={TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABELS[value] }))}
              value={task.priority}
              onChange={(value) => change.mutate({ priority: value as TaskPriority })}
            />
          ) : (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Priority</span>
              <span className="flex min-h-9 items-center">
                <PriorityBadge priority={task.priority} />
              </span>
            </div>
          )}
        </div>
        {stages.length > 1 && (
          <div className="w-full sm:w-56">
            <SelectField
              label="Stage"
              disabled={change.isPending}
              options={stages.map((value) => ({ value, label: TASK_STAGE_LABELS[value] }))}
              value={task.stage}
              onChange={(value) => go(value as TaskStage)}
            />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Due</span>
          <span className="flex min-h-9 items-center">
            {task.dueDate ? (
              <DueDate date={task.dueDate} overdue={task.overdue} />
            ) : (
              <span className="text-sm text-muted-foreground">Not set</span>
            )}
          </span>
        </div>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <AttachButton taskId={task.id} label="Attachment" />
          {editsDetails && (
            <FormDialog
              title="Edit task"
              trigger="Edit"
              variant="outline"
              icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
              side
            >
              {(close) => (
                <TaskForm
                  projectId={project.id}
                  selfId={viewer.id}
                  options={options}
                  task={task}
                  onSaved={close}
                />
              )}
            </FormDialog>
          )}
        </div>
      </div>

      {form && (
        <FormPanel
          title={FORM_TITLES[form](task.title)}
          side
          open
          onOpenChange={(next) => !next && setForm(null)}
        >
          {(close) => (
            <MoveForm form={form} taskId={task.id} projectId={project.id} onDone={close} />
          )}
        </FormPanel>
      )}

      {clientPanel && <ClientPanel task={task} initial={clientPanel} />}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Section title="Description">
            {task.description ? (
              <p className="wrap-anywhere whitespace-pre-wrap">{task.description}</p>
            ) : (
              <p className="text-sm text-muted-foreground">No description.</p>
            )}
          </Section>
          {partOf && (
            <Section
              title="Part of"
              description="This is how the client work stands. Completing this card does not change it, and is not the client’s approval."
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {seesProject ? (
                  <Link
                    href={`/projects/${project.id}/tasks/${partOf.id}`}
                    className="font-semibold wrap-anywhere text-primary hover:underline"
                  >
                    {partOf.title}
                  </Link>
                ) : (
                  <span className="font-semibold wrap-anywhere">{partOf.title}</span>
                )}
                <ClientStatusBadge status={partOf.status} />
                {partOf.cancelled && <Badge variant="outline">Cancelled</Badge>}
                {partOf.dueDate && (
                  <span className="inline-flex items-center gap-1.5 text-sm">
                    Due <DueDate date={partOf.dueDate} overdue={partOf.overdue} />
                  </span>
                )}
              </div>
            </Section>
          )}
          <AttachmentsSection card={data} />
          <CommentsSection card={data} />
          <Section title="Details">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
              {task.client && (
                <Fact term="Client work">{CLIENT_WORK_TYPE_LABELS[task.client.type]}</Fact>
              )}
              {data.waitingFor.length > 0 && (
                <Fact term="Waiting for">{data.waitingFor.join(", ")}</Fact>
              )}
              <Fact term="Owner">{task.ownerName}</Fact>
              <Fact term="Members">
                {task.members.map((m) => m.name).join(", ") || "None"}
              </Fact>
              <Fact term="Estimated hours">{task.estimatedHours}</Fact>
              <Fact term="Start date">
                {task.startDate ? formatDate(task.startDate) : "Not set"}
              </Fact>
              <Fact term="End date">{task.dueDate ? formatDate(task.dueDate) : "Not set"}</Fact>
              <Fact term="Added by">
                {task.fromCall ? "A voice agent, on a call" : (task.createdByName ?? "Not recorded")}
              </Fact>
            </dl>
          </Section>
        </div>
        <Activity card={data} />
      </div>
    </div>
  );
}
