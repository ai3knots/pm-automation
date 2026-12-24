"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, CircleCheck, Link2, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { AttachmentsSection } from "@/components/attachments/attachments-section";
import { AttachButton } from "@/components/attachments/upload";
import { CommentsSection } from "@/components/comments/comments-section";
import { LazyCommentEditor } from "@/components/comments/lazy-editor";
import { RichText } from "@/components/comments/rich-text";
import { DueDate } from "@/components/due-date";
import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import { FormError, SelectField } from "@/components/form-fields";
import { type Crumb, PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ClientStatusBadge, PriorityBadge, TaskStageBadge } from "@/components/status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { clientMoveRefusal } from "@/lib/client-task";
import { type DescriptionDoc, textComment } from "@/lib/comment-doc";
import { formatDate, formatDateTime } from "@/lib/dates";
import { type CardPageDto, CLIENT_WORK_TYPE_LABELS } from "@/lib/domain";
import { managesAccounts, type StaffRole } from "@/lib/roles";
import {
  canArchiveCard,
  canChangeMembers,
  canChangeOwner,
  canEditCard,
  canHandOver,
  moveRefusal,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STAGE_LABELS,
  TASK_STAGES,
  type TaskPriority,
  type TaskStage,
} from "@/lib/task-board";
import { useUnsavedWarning } from "@/lib/unsaved";
import type { CardPageWithMetaDto } from "@/server/card-views";

import { CardMembersForm } from "./card-members";
import { ClientBadges } from "./client-badges";
import { PeopleStack } from "./people";
import { TaskChecklists } from "./task-checklists";
import { TaskForm } from "./task-form";

/** How much activity shows before asking for the rest. */
const RECENT = 5;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="text-sm wrap-anywhere">{children}</dd>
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
                {entry.who},{" "}
                <span className="tabular-nums">{formatDateTime(entry.at, card.timeZone)}</span>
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

type CardPatch = {
  stage?: TaskStage;
  priority?: TaskPriority;
  ownerId?: string;
  startDate?: string | null;
  dueDate?: string | null;
  descriptionDoc?: object | null;
  archived?: boolean;
};

export function CardView({
  viewer,
  seesProject,
  initialCard,
}: {
  viewer: { id: string; role: StaffRole };
  /** Whether this person may open the project's other cards, not just their own. */
  seesProject: boolean;
  initialCard: CardPageDto | CardPageWithMetaDto;
}) {
  const queryClient = useQueryClient();
  const { id } = initialCard.task;
  const projectId = initialCard.project.id;
  const cardQueryKey = ["projects", projectId, "cards", id] as const;

  const { data, error } = useQuery({
    queryKey: cardQueryKey,
    queryFn: () => api<CardPageWithMetaDto>(`/tasks/${id}`),
    initialData: initialCard as CardPageWithMetaDto,
  });
  const { task, project, partOf, options } = data;
  const checklists = data.checklists ?? [];
  const descriptionDoc = data.descriptionDoc ?? null;
  const archivedAt = data.archivedAt ?? null;
  const isArchived = archivedAt !== null;

  const [editingDesc, setEditingDesc] = useState(false);
  const [draftDoc, setDraftDoc] = useState<object | null>(
    descriptionDoc ?? (task.description ? textComment([{ type: "text", text: task.description }]) : null),
  );
  const [startDateDraft, setStartDateDraft] = useState<string | null>(null);
  const [dueDateDraft, setDueDateDraft] = useState<string | null>(null);

  useUnsavedWarning(editingDesc);

  const change = useMutation({
    mutationFn: (values: CardPatch) => api(`/tasks/${id}`, { method: "PATCH", body: values }),
    meta: { success: "Card saved" },
    onMutate: async (values) => {
      await queryClient.cancelQueries({ queryKey: cardQueryKey });
      const previous = queryClient.getQueryData<CardPageWithMetaDto>(cardQueryKey);
      if (previous) {
        const nextOwner =
          values.ownerId !== undefined
            ? [...options.owners, ...options.members].find((o) => o.id === values.ownerId)
            : undefined;
        queryClient.setQueryData<CardPageWithMetaDto>(cardQueryKey, {
          ...previous,
          ...(values.descriptionDoc !== undefined
            ? { descriptionDoc: values.descriptionDoc as DescriptionDoc | null }
            : {}),
          ...(values.archived !== undefined
            ? { archivedAt: values.archived ? new Date().toISOString() : null }
            : {}),
          task: {
            ...previous.task,
            ...(values.stage !== undefined ? { stage: values.stage } : {}),
            ...(values.priority !== undefined ? { priority: values.priority } : {}),
            ...(values.ownerId !== undefined
              ? {
                  ownerId: values.ownerId,
                  ownerName: nextOwner?.name ?? previous.task.ownerName,
                }
              : {}),
            ...(values.startDate !== undefined ? { startDate: values.startDate } : {}),
            ...(values.dueDate !== undefined ? { dueDate: values.dueDate } : {}),
          },
        });
      }
      return { previous };
    },
    onError: (_err, _values, context) => {
      if (context?.previous) {
        queryClient.setQueryData(cardQueryKey, context.previous);
      }
    },
    onSuccess: (_result, values) => {
      if (values.descriptionDoc !== undefined) {
        setEditingDesc(false);
      }
    },
    onSettled: () => {
      setStartDateDraft(null);
      setDueDateDraft(null);
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const refreshBrief = useMutation({
    mutationFn: () => api(`/tasks/${id}/brief`, { method: "POST", body: {} }),
    meta: { success: "Description refreshed from the brief" },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: cardQueryKey });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const pendingField = change.isPending ? change.variables : undefined;
  const stagePending = pendingField?.stage !== undefined;
  const ownerPending = pendingField?.ownerId !== undefined;
  const priorityPending = pendingField?.priority !== undefined;
  const startDatePending = pendingField?.startDate !== undefined;
  const dueDatePending = pendingField?.dueDate !== undefined;
  const archivePending = pendingField?.archived !== undefined;
  const descPending = pendingField?.descriptionDoc !== undefined;

  const refusal = (to: TaskStage) =>
    task.client ? clientMoveRefusal(viewer, task, to) : moveRefusal(viewer, task, to);
  const allowed = (to: TaskStage) => refusal(to) === null;

  const done = task.stage === "completed" || task.stage === "published";
  const toggleTo: TaskStage = done ? "todo" : "completed";
  const canToggle = !isArchived && task.stage !== "cancelled" && allowed(toggleTo);
  const stages = TASK_STAGES.filter((s) => s === task.stage || allowed(s));
  // A department head who owns client work edits its details too; the server keeps the
  // name, due date and what the client is told for account management.
  const editable = canEditCard(viewer, task);
  const canEditDates = editable && (!task.client || managesAccounts(viewer.role));
  const canModifyChecklist =
    editable || task.ownerId === viewer.id || task.members.some((m) => m.id === viewer.id);
  const archivable = canArchiveCard(viewer, task);
  // A department head hands their own card to someone who reports to them.
  const ownerChoices = canChangeOwner(viewer)
    ? options.owners
    : canHandOver(viewer, task) && options.members.length > 0
      ? [{ id: task.ownerId, name: task.ownerName }, ...options.members]
      : [];
  const memberChoices = options.members.filter((person) => person.id !== task.ownerId);
  const board = `/projects/${project.id}/tasks`;
  const crumbs: Crumb[] = [
    { label: "Projects", href: "/projects" },
    { label: project.bookTitle, href: `/projects/${project.id}` },
    { label: "Tasks", href: board },
    { label: task.title },
  ];

  async function copyLink() {
    const url = `${window.location.origin}/projects/${project.id}/tasks/${task.id}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Card link copied");
    } catch {
      toast.error("Could not copy link");
    }
  }

  function startEditingDesc() {
    setDraftDoc(
      descriptionDoc ??
        (task.description ? textComment([{ type: "text", text: task.description }]) : null),
    );
    setEditingDesc(true);
  }

  function saveDescription() {
    change.mutate({ descriptionDoc: draftDoc });
  }

  function commitStartDate(next: string) {
    const normalized = next.trim();
    if (normalized !== "" && !ISO_DATE.test(normalized)) {
      setStartDateDraft(task.startDate ?? "");
      return;
    }
    const target = normalized || null;
    if (target !== (task.startDate ?? null)) {
      change.mutate({ startDate: target });
    }
  }

  function commitDueDate(next: string) {
    const normalized = next.trim();
    if (normalized !== "" && !ISO_DATE.test(normalized)) {
      setDueDateDraft(task.dueDate ?? "");
      return;
    }
    const target = normalized || null;
    if (target !== (task.dueDate ?? null)) {
      change.mutate({ dueDate: target });
    }
  }

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={copyLink}>
        <Link2 data-icon="inline-start" aria-hidden="true" />
        Copy link
      </Button>
      {canToggle && (
        <Button
          variant={done ? "default" : "outline"}
          aria-pressed={done}
          disabled={stagePending}
          onClick={() => change.mutate({ stage: toggleTo })}
        >
          {stagePending ? (
            <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
          ) : (
            <CircleCheck data-icon="inline-start" aria-hidden="true" />
          )}
          {done ? "Completed" : "Mark complete"}
        </Button>
      )}
      {archivable &&
        (isArchived ? (
          <Button
            type="button"
            variant="outline"
            disabled={archivePending}
            onClick={() => change.mutate({ archived: false })}
          >
            {archivePending ? (
              <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
            ) : (
              <ArchiveRestore data-icon="inline-start" aria-hidden="true" />
            )}
            Restore
          </Button>
        ) : (
          <ConfirmButton
            title="Archive this card?"
            description="Archived cards are hidden from active boards and calendars. You can restore it at any time."
            confirm="Archive"
            confirmVariant="destructive"
            variant="outline"
            disabled={archivePending}
            onConfirm={() => change.mutate({ archived: true })}
          >
            {archivePending ? (
              <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
            ) : (
              <Archive data-icon="inline-start" aria-hidden="true" />
            )}
            Archive
          </ConfirmButton>
        ))}
    </div>
  );

  const propertiesPanel = (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4">
      <div className="min-w-0">
        {!isArchived && ownerChoices.length > 0 ? (
          <div className="flex flex-col gap-1">
            <SelectField
              label="Owner"
              disabled={ownerPending}
              options={ownerChoices.map((p) => ({ value: p.id, label: p.name }))}
              value={task.ownerId}
              onChange={(value) => change.mutate({ ownerId: value })}
            />
            {ownerPending && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Spinner className="size-3" aria-hidden="true" />
                Saving…
              </span>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Owner</span>
            <span className="flex min-h-9 items-center text-sm">{task.ownerName}</span>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">Members</span>
        <div className="flex min-h-9 items-center gap-2">
          <PeopleStack owner={{ id: task.ownerId, name: task.ownerName }} members={task.members} />
          {canChangeMembers(viewer, task) && !isArchived && memberChoices.length > 0 && (
            <FormDialog
              title="Task members"
              trigger="Add"
              triggerLabel="Add or remove members"
              variant="outline"
              size="sm"
              icon={<Plus data-icon="inline-start" aria-hidden="true" />}
            >
              {(close) => <CardMembersForm task={task} choices={memberChoices} onSaved={close} />}
            </FormDialog>
          )}
        </div>
      </div>

      <div className="min-w-0">
        {editable && !isArchived ? (
          <div className="flex flex-col gap-1">
            <SelectField
              label="Priority"
              disabled={priorityPending}
              options={TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABELS[value] }))}
              value={task.priority}
              onChange={(value) => change.mutate({ priority: value as TaskPriority })}
            />
            {priorityPending && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Spinner className="size-3" aria-hidden="true" />
                Saving…
              </span>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Priority</span>
            <span className="flex min-h-9 items-center">
              <PriorityBadge priority={task.priority} />
            </span>
          </div>
        )}
      </div>

      {stages.length > 1 && !isArchived && (
        <div className="min-w-0">
          <div className="flex flex-col gap-1">
            <SelectField
              label="Stage"
              disabled={stagePending}
              options={stages.map((value) => ({ value, label: TASK_STAGE_LABELS[value] }))}
              value={task.stage}
              onChange={(value) => change.mutate({ stage: value as TaskStage })}
            />
            {stagePending && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Spinner className="size-3" aria-hidden="true" />
                Saving…
              </span>
            )}
          </div>
        </div>
      )}

      <div className="min-w-0">
        {canEditDates && !isArchived ? (
          <Field className="gap-1.5">
            <FieldLabel htmlFor={`card-start-${task.id}`}>Start date</FieldLabel>
            <Input
              id={`card-start-${task.id}`}
              type="date"
              disabled={startDatePending}
              value={startDateDraft ?? (task.startDate ?? "")}
              onChange={(e) => {
                const next = e.target.value;
                setStartDateDraft(next);
                if (next === "" || ISO_DATE.test(next)) {
                  commitStartDate(next);
                }
              }}
              onBlur={() => commitStartDate(startDateDraft ?? (task.startDate ?? ""))}
            />
            {startDatePending && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Spinner className="size-3" aria-hidden="true" />
                Saving…
              </span>
            )}
          </Field>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Start date</span>
            <span className="flex min-h-9 items-center text-sm tabular-nums">
              {task.startDate ? formatDate(task.startDate) : "Not set"}
            </span>
          </div>
        )}
      </div>

      <div className="min-w-0">
        {canEditDates && !isArchived ? (
          <Field className="gap-1.5">
            <FieldLabel htmlFor={`card-due-${task.id}`}>Due date</FieldLabel>
            <Input
              id={`card-due-${task.id}`}
              type="date"
              disabled={dueDatePending}
              value={dueDateDraft ?? (task.dueDate ?? "")}
              onChange={(e) => {
                const next = e.target.value;
                setDueDateDraft(next);
                if (next === "" || ISO_DATE.test(next)) {
                  commitDueDate(next);
                }
              }}
              onBlur={() => commitDueDate(dueDateDraft ?? (task.dueDate ?? ""))}
            />
            {dueDatePending && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Spinner className="size-3" aria-hidden="true" />
                Saving…
              </span>
            )}
          </Field>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Due</span>
            <span className="flex min-h-9 items-center">
              {task.dueDate ? (
                <DueDate date={task.dueDate} overdue={task.overdue} />
              ) : (
                <span className="text-sm text-muted-foreground">Not set</span>
              )}
            </span>
          </div>
        )}
      </div>

      <Separator />

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
        {task.client && (
          <Fact term="Client work">{CLIENT_WORK_TYPE_LABELS[task.client.type]}</Fact>
        )}
        {task.client?.told && (
          <Fact term="Client next step">{task.client.told.nextStep ?? "Not set"}</Fact>
        )}
        <Fact term="Estimated hours">{task.estimatedHours}</Fact>
        <Fact term="Added by">
          {task.fromCall ? "A voice agent, on a call" : (task.createdByName ?? "Not recorded")}
        </Fact>
      </dl>

      {(!isArchived || (editable && !isArchived)) && (
        <div className="flex flex-wrap gap-2">
          {!isArchived && <AttachButton taskId={task.id} label="Attachment" />}
          {editable && !isArchived && (
            <FormDialog
              title="Edit task"
              trigger="Edit"
              variant="outline"
              size="sm"
              icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
              wide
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
      )}
    </div>
  );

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
        actions={headerActions}
      />

      {isArchived && (
        <Alert className="border-theirs/30 bg-theirs-surface text-theirs">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              This card was archived on{" "}
              <span className="tabular-nums">{formatDateTime(archivedAt, data.timeZone)}</span>.
            </span>
            {archivable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={archivePending}
                onClick={() => change.mutate({ archived: false })}
              >
                <ArchiveRestore data-icon="inline-start" aria-hidden="true" />
                Restore card
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      <FormError error={error ?? change.error} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Section
            title="Description"
            actions={
              editable &&
              !isArchived &&
              !editingDesc && (
                <Button type="button" variant="ghost" size="sm" onClick={startEditingDesc}>
                  <Pencil data-icon="inline-start" aria-hidden="true" />
                  Edit
                </Button>
              )
            }
          >
            {editingDesc ? (
              <div
                className="flex flex-col gap-2"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setEditingDesc(false);
                  }
                }}
              >
                <LazyCommentEditor
                  people={[]}
                  enableMentions={false}
                  initialContent={
                    (draftDoc as DescriptionDoc | null) ??
                    (descriptionDoc as DescriptionDoc | null) ??
                    undefined
                  }
                  label="Task description"
                  onChange={setDraftDoc}
                  onSubmit={saveDescription}
                />
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={descPending}
                    onClick={saveDescription}
                  >
                    {descPending && (
                      <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
                    )}
                    Save
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={descPending}
                    onClick={() => setEditingDesc(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : descriptionDoc ? (
              <RichText doc={descriptionDoc} />
            ) : task.description ? (
              <p className="text-sm wrap-anywhere whitespace-pre-wrap">{task.description}</p>
            ) : editable && !isArchived ? (
              <button
                type="button"
                onClick={startEditingDesc}
                className="text-left text-sm text-muted-foreground hover:text-foreground"
              >
                Add a description…
              </button>
            ) : (
              <p className="text-sm text-muted-foreground">No description.</p>
            )}
            {task.briefFrom && !editingDesc && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>
                  Kept up to date from the {task.briefFrom.label} form · updated{" "}
                  {new Date(task.briefFrom.syncedAt).toLocaleDateString()}
                </span>
                {editable && !isArchived && (
                  <Button type="button" variant="ghost" size="sm" disabled={refreshBrief.isPending} onClick={() => refreshBrief.mutate()}>
                    Refresh from brief
                  </Button>
                )}
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/projects/${project.id}/briefs`}>Open the brief</Link>
                </Button>
              </div>
            )}
          </Section>

          <TaskChecklists
            taskId={task.id}
            projectId={project.id}
            items={checklists}
            canEdit={canModifyChecklist}
            archived={isArchived}
          />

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
          <AttachmentsSection card={data} archived={isArchived} />
          <CommentsSection
            card={data}
            viewerId={viewer.id}
            viewerRole={viewer.role}
          />
        </div>

        <aside className="flex flex-col gap-6 lg:sticky lg:top-6">
          {propertiesPanel}
          <Activity card={data} />
        </aside>
      </div>
    </div>
  );
}
