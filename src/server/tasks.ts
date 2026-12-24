// Task cards: staff work, and client-facing cards, which are the client work
// itself. A client-facing card moves only as client-task.ts allows, whoever asks.
import { and, asc, desc, eq, inArray, isNull, ne, notInArray, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import type { Db } from "../db/client";
import { briefs, projectAccountManagers, projects, type RecordChange, staffUsers, taskChecklists, taskMembers, tasks } from "../db/schema";
import { clientMoveRefusal, whoseMove } from "../lib/client-task";
import { CARD_BRIEF } from "../lib/card-brief";
import { BRIEF_TYPE_LABELS } from "../lib/intake";
import { syncNewCardBrief } from "./card-brief";
import {
  CommentDocError,
  type DescriptionDoc,
  plainText,
  readDescriptionDoc,
  textComment,
} from "../lib/comment-doc";
import { dateIn, formatDate } from "../lib/dates";
import {
  type CardOptionsDto,
  type ClientCardDto,
  CLIENT_WORK_TYPE_LABELS,
  workTitle,
  type PersonRef,
  type StaffDto,
  type TaskDto,
} from "../lib/domain";
import { generateKeyBetween } from "../lib/fractional-index";
import { CARD_FORM, FORM_WAIT_LABELS } from "../lib/handoff";
import type { BriefType } from "../lib/intake";
import { type Actor, can, scopeOf } from "../lib/rbac";
import {
  canArchiveCard,
  canChangeMember,
  canChangeOwner,
  canGiveCard,
  canCreateCard,
  canEditCard,
  CLOSED_STAGES,
  isClosedStage,
  moveRefusal,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STAGE_LABELS,
  type TaskPriority,
  type TaskStage,
} from "../lib/task-board";
import { ensureActor, loadActorById, visibleTasksWhere } from "./access";
import { requireActiveStaff } from "./assignees";
import {
  asClientWork,
  checkName,
  describeChanges,
  isClientWork,
  nameIn,
} from "./client-tasks";
import { AppError } from "./errors";
import { getTeamIds } from "./org-chart";
import { isProjectMember, joined, joinProject, requireProjectView } from "./project-access";
import { businessTimeZone } from "./time-zone";
import { diff, recordChange } from "./timeline";
import { compareUrgency, isOverdue } from "./urgency";
import { parse, parseId, taskCreate, taskUpdate } from "./validation";
import { bulkTaskAction, descriptionDocInput, fractionalPosition } from "./validation-tasks";

export type TaskWithMetaDto = TaskDto & {
  position: string | null;
  descriptionDoc: DescriptionDoc | null;
  checklist: { done: number; total: number };
  archivedAt: string | null;
};

const taskCreateExtended = taskCreate.extend({
  position: fractionalPosition.optional(),
  descriptionDoc: descriptionDocInput,
});

const taskUpdateExtended = taskUpdate.extend({
  position: fractionalPosition.optional(),
  descriptionDoc: descriptionDocInput,
  archived: z.boolean().optional(),
});

const owner = alias(staffUsers, "card_owner");
const maker = alias(staffUsers, "card_maker");

/** The owner or one of the members. */
function isTheirs(staffId: string) {
  return or(
    eq(tasks.assigneeId, staffId),
    sql`exists (select 1 from ${taskMembers} tm where tm.task_id = ${tasks.id} and tm.staff_id = ${staffId})`,
  );
}

/**
 * The cards someone may read, using 4-tier RBAC visibility (`ensureActor` + `visibleTasksWhere`).
 */
export async function readableBy(db: Db, staff: Actor | StaffDto): Promise<SQL | undefined> {
  const actor = await ensureActor(db, staff);
  return visibleTasksWhere(db, actor, "tasks.read");
}

async function membersOf(db: Db, taskIds: string[]) {
  const rows = taskIds.length
    ? await db
        .select({ taskId: taskMembers.taskId, id: staffUsers.id, name: staffUsers.name })
        .from(taskMembers)
        .innerJoin(staffUsers, eq(taskMembers.staffId, staffUsers.id))
        .where(inArray(taskMembers.taskId, taskIds))
        .orderBy(asc(staffUsers.name), asc(staffUsers.id))
    : [];
  const result = new Map<string, PersonRef[]>();
  for (const { taskId, ...person } of rows) {
    result.set(taskId, [...(result.get(taskId) ?? []), person]);
  }
  return result;
}

async function checklistsOf(db: Db, taskIds: string[]) {
  if (taskIds.length === 0) return new Map<string, { done: number; total: number }>();
  const rows = await db
    .select({
      taskId: taskChecklists.taskId,
      total: sql<number>`count(*)::int`,
      done: sql<number>`count(*) filter (where ${taskChecklists.completedAt} is not null)::int`,
    })
    .from(taskChecklists)
    .where(inArray(taskChecklists.taskId, taskIds))
    .groupBy(taskChecklists.taskId);
  return new Map(rows.map((r) => [r.taskId, { done: r.done, total: r.total }]));
}

type Row = typeof tasks.$inferSelect;

/** What a client-facing card carries for the board. */
function clientCardOf(task: Row, manages: boolean): ClientCardDto | null {
  if (!task.clientType) return null;
  return {
    type: task.clientType,
    told: manages ? { nextStep: task.clientNextStep } : null,
  };
}

/** The forms each project is still waiting on, by project. */
async function formWaits(db: Db, projectIds: string[]) {
  const result = new Map<string, Set<BriefType>>();
  if (projectIds.length === 0) return result;
  const rows = await db
    .select({ projectId: briefs.projectId, type: briefs.type })
    .from(briefs)
    .where(and(inArray(briefs.projectId, projectIds), inArray(briefs.status, ["sent", "needs_information"])));
  for (const { projectId, type } of rows) {
    result.set(projectId, (result.get(projectId) ?? new Set()).add(type));
  }
  return result;
}

function formWaitOf(task: Row, waiting: Map<string, Set<BriefType>>): string | null {
  const form = task.clientType ? CARD_FORM[task.clientType] : undefined;
  if (!form || isClosedStage(task.stage) || !waiting.get(task.projectId)?.has(form)) return null;
  return FORM_WAIT_LABELS[form];
}

export async function selectTasks(
  db: Db,
  where: SQL | undefined,
  {
    actor,
    now = new Date(),
    includeArchived = false,
  }: { actor?: Actor | StaffDto; now?: Date; includeArchived?: boolean } = {},
): Promise<TaskWithMetaDto[]> {
  const archiveFilter = includeArchived
    ? undefined
    : and(isNull(tasks.archivedAt), isNull(projects.archivedAt));
  const combinedWhere = where && archiveFilter ? and(where, archiveFilter) : (where ?? archiveFilter);

  const rows = await db
    .select({
      task: tasks,
      bookTitle: projects.bookTitle,
      ownerName: owner.name,
      createdByName: maker.name,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(owner, eq(tasks.assigneeId, owner.id))
    .leftJoin(maker, eq(tasks.createdById, maker.id))
    .where(combinedWhere)
    .orderBy(asc(tasks.position), asc(tasks.createdAt));

  const taskIds = rows.map((row) => row.task.id);
  const [members, checklists] = await Promise.all([
    membersOf(db, taskIds),
    checklistsOf(db, taskIds),
  ]);
  const waiting = await formWaits(db, [...new Set(rows.map((row) => row.task.projectId))]);
  const today = dateIn(businessTimeZone(), now);
  const fullActor = actor ? await ensureActor(db, actor) : undefined;
  const manages = fullActor !== undefined && can(fullActor, "client_comms.read");
  return rows.map(({ task, bookTitle, ownerName, createdByName }) => ({
    id: task.id,
    projectId: task.projectId,
    bookTitle,
    title: task.title,
    description: task.description,
    descriptionDoc: task.descriptionDoc ?? null,
    position: task.position ?? null,
    checklist: checklists.get(task.id) ?? { done: 0, total: 0 },
    archivedAt: task.archivedAt ? task.archivedAt.toISOString() : null,
    stage: task.stage,
    priority: task.priority,
    estimatedHours: task.estimatedHours,
    startDate: task.startDate,
    dueDate: task.dueDate,
    ownerId: task.assigneeId,
    ownerName,
    members: members.get(task.id) ?? [],
    relatedTaskId: task.relatedTaskId,
    client: clientCardOf(task, manages),
    formWait: formWaitOf(task, waiting),
    briefFrom:
      task.briefHash && task.briefSyncedAt && task.clientType && CARD_BRIEF[task.clientType]
        ? { label: BRIEF_TYPE_LABELS[CARD_BRIEF[task.clientType].brief], syncedAt: task.briefSyncedAt.toISOString() }
        : null,
    createdByName,
    fromCall: task.agentSessionId !== null,
    createdAt: task.createdAt.toISOString(),
    overdue: isOverdue({ dueDate: task.dueDate, status: task.stage }, today),
  }));
}

/** Unfinished before finished, then most urgent, then highest priority. */
export const compareCards = (a: TaskDto, b: TaskDto) =>
  Number(isClosedStage(a.stage)) - Number(isClosedStage(b.stage)) ||
  compareUrgency(a, b) ||
  TASK_PRIORITIES.indexOf(b.priority) - TASK_PRIORITIES.indexOf(a.priority);

export async function listProjectTasks(db: Db, actor: Actor | StaffDto, projectId: string) {
  const fullActor = await ensureActor(db, actor);
  const id = await requireProjectView(db, fullActor, projectId);
  const readWhere = await readableBy(db, fullActor);
  const found = await selectTasks(db, and(eq(tasks.projectId, id), readWhere), {
    actor: fullActor,
  });
  return found.sort(compareCards);
}

/** A card this person may read, as it is stored. To anyone else it does not exist. */
export async function requireCard(
  db: Db,
  actor: Actor | StaffDto,
  taskId: string,
  { includeArchived = false }: { includeArchived?: boolean } = {},
) {
  const fullActor = await ensureActor(db, actor);
  const readWhere = await readableBy(db, fullActor);
  const [card] = await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.id, parseId(taskId)),
        includeArchived ? undefined : isNull(tasks.archivedAt),
        readWhere,
      ),
    );
  if (!card) throw new AppError(404, "Task not found");
  return card;
}

/** Everyone who may read this card, matching `visibleTasksWhere` / `readableBy`. */
export async function readersOf(db: Db, card: typeof tasks.$inferSelect): Promise<PersonRef[]> {
  const staff = await db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true))
    .orderBy(asc(staffUsers.name), asc(staffUsers.id));

  const [project] = await db
    .select({
      pmId: projects.pmId,
      amId: projects.amId,
      createdById: projects.createdById,
    })
    .from(projects)
    .where(eq(projects.id, card.projectId));

  const extraAms = await db
    .select({ staffId: projectAccountManagers.staffId })
    .from(projectAccountManagers)
    .where(eq(projectAccountManagers.projectId, card.projectId));

  const projectLeadership = new Set(
    [
      project?.pmId,
      project?.amId,
      project?.createdById,
      ...extraAms.map((a) => a.staffId),
    ].filter((id): id is string => Boolean(id)),
  );

  const cardMemberIds = ((await membersOf(db, [card.id])).get(card.id) ?? []).map((m) => m.id);
  const onCard = new Set([card.assigneeId, ...cardMemberIds]);

  const readers: PersonRef[] = [];
  for (const s of staff) {
    const actor = await loadActorById(db, s.id);
    if (!actor) continue;
    const scope = scopeOf(actor, "tasks.read");
    if (!scope) continue;
    if (scope === "all") {
      readers.push({ id: s.id, name: s.name });
      continue;
    }
    if (scope === "own") {
      if (onCard.has(s.id)) readers.push({ id: s.id, name: s.name });
      continue;
    }
    if (scope === "assigned") {
      if (onCard.has(s.id) || projectLeadership.has(s.id)) {
        readers.push({ id: s.id, name: s.name });
      }
      continue;
    }
    // downline
    const teamIds = await getTeamIds(db, s.id);
    if (teamIds.length === 0) continue;
    const teamSet = new Set(teamIds);
    if (scopeOf(actor, "client_comms.read")) {
      const hasLeadership = [...projectLeadership].some((id) => teamSet.has(id));
      if (onCard.has(s.id) || teamSet.has(card.assigneeId) || hasLeadership) {
        readers.push({ id: s.id, name: s.name });
      }
    } else {
      const inTeam = teamSet.has(card.assigneeId) || cardMemberIds.some((id) => teamSet.has(id));
      if (inTeam && (card.agentSessionId === null || onCard.has(s.id))) {
        readers.push({ id: s.id, name: s.name });
      }
    }
  }
  return readers;
}

const unfinished = notInArray(tasks.stage, [...CLOSED_STAGES]);

/** Unfinished cards this person owns or is a member of. */
export async function listOpenTasksFor(db: Db, staffId: string, now = new Date()) {
  return (await selectTasks(db, and(isTheirs(staffId), unfinished), { now })).sort(compareCards);
}

/** Unfinished cards by project, whoever they belong to. */
export async function listOpenTasks(db: Db) {
  return db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(and(unfinished, isNull(tasks.archivedAt)));
}

const activeStaff = (db: Db) =>
  db
    .select({ id: staffUsers.id, name: staffUsers.name, reportsToId: staffUsers.reportsToId })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true))
    .orderBy(asc(staffUsers.name), asc(staffUsers.id));

export async function getCardOptions(
  db: Db,
  actorOrDto: Actor | StaffDto,
  projectId: string,
): Promise<CardOptionsDto> {
  const actor = await ensureActor(db, actorOrDto);
  const id = await requireProjectView(db, actor, projectId);
  const everyone = can(actor, "client_comms.write");
  const head = !everyone && can(actor, "tasks.manage", "downline");
  const staff = await activeStaff(db);
  const ref = ({ id, name }: PersonRef) => ({ id, name });
  const related = await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, id),
        isClientWork,
        isNull(tasks.archivedAt),
        ne(tasks.stage, "cancelled"),
      ),
    )
    .orderBy(asc(tasks.createdAt));
  return {
    canCreate: canCreateCard(actor, await isProjectMember(db, id, actor.id)),
    owners: staff.filter((s) => everyone || (head && s.id === actor.id)).map(ref),
    members: staff.filter((s) => everyone || (head && s.reportsToId === actor.id)).map(ref),
    clientTasks: related.map((t) => ({ id: t.id, title: workTitle(asClientWork(t)) })),
    canAddClientWork: everyone,
  };
}

function checkDates(startDate: string | null, dueDate: string | null) {
  if (startDate && dueDate && dueDate < startDate) {
    throw new AppError(400, "The end date cannot be before the start date");
  }
}

async function checkRelated(db: Db, projectId: string, relatedTaskId: string | null) {
  if (!relatedTaskId) return;
  const [found] = await db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(and(eq(tasks.id, relatedTaskId), isClientWork, isNull(tasks.archivedAt)));
  if (found?.projectId !== projectId) {
    throw new AppError(400, "That client work is not on this project");
  }
}

function resolveDescriptionPair(
  description: string | null | undefined,
  descriptionDoc: unknown,
): { description?: string | null; descriptionDoc?: DescriptionDoc | null } {
  if (descriptionDoc !== undefined) {
    if (descriptionDoc === null) {
      return { description: null, descriptionDoc: null };
    }
    try {
      const doc = readDescriptionDoc(descriptionDoc);
      const text = plainText(doc) || null;
      return { description: text, descriptionDoc: doc };
    } catch (err) {
      throw new AppError(400, err instanceof CommentDocError ? err.message : "Invalid description");
    }
  }
  if (description !== undefined) {
    if (description === null) {
      return { description: null, descriptionDoc: null };
    }
    return {
      description,
      descriptionDoc: textComment([{ type: "text", text: description }]),
    };
  }
  return {};
}

const NOT_CLIENT_WORK = "Only client work has a type or a next step for the client";
const NOT_A_PART = "Client work cannot be part of other client work";

const NOT_YOURS_TO_ADD = "You can only add or remove people who report to you, on your own cards";
const NOT_YOURS_TO_GIVE = "Only account management can change a card’s owner, or a department head giving their own card to someone who reports to them";

/** `stage` is for the CRM's own cards, such as the work a plan starts. A person's request cannot set it. */
export async function createTask(
  db: Db,
  actorOrDto: Actor | StaffDto,
  projectId: string,
  input: unknown,
  /** `internal`: the CRM's own chore, which the ERP is never sent. */
  options: { stage?: TaskStage; internal?: boolean } = {},
) {
  const {
    ownerId: requestedOwnerId,
    memberIds = [],
    relatedTaskId,
    clientType,
    clientNextStep,
    position: requestedPosition,
    descriptionDoc: rawDescriptionDoc,
    ...values
  } = parse(taskCreateExtended, input);
  const created = await db.transaction(async (tx) => {
    const actor = await ensureActor(tx, actorOrDto);
    const ownerId = requestedOwnerId ?? actor.id;
    if (!can(actor, "tasks.create")) {
      throw new AppError(403, "Only account management or a department head can add cards");
    }
    const id = await requireProjectView(tx, actor, projectId);
    if (!canCreateCard(actor, await isProjectMember(tx, id, actor.id))) {
      throw new AppError(403, "Only account management or a department head can add cards");
    }
    if (ownerId !== actor.id && !canChangeOwner(actor)) {
      throw new AppError(403, "A card you add is yours. An account manager can give it to someone else");
    }
    const cardOwner = await requireActiveStaff(tx, ownerId);
    const members = [...new Set(memberIds)].filter((m) => m !== ownerId);
    const names: string[] = [];
    for (const memberId of members) {
      const person = await requireActiveStaff(tx, memberId);
      if (!canChangeMember(actor, { ownerId }, person)) throw new AppError(403, NOT_YOURS_TO_ADD);
      names.push(person.name);
    }
    checkDates(values.startDate ?? null, values.dueDate ?? null);
    if (clientType) {
      if (!can(actor, "client_comms.write")) {
        throw new AppError(403, "Only account management can add client work");
      }
      if (relatedTaskId) throw new AppError(400, NOT_A_PART);
      checkName(clientType, nameIn(clientType, values.title));
    } else if (clientNextStep) {
      throw new AppError(400, NOT_CLIENT_WORK);
    }
    await checkRelated(tx, id, relatedTaskId ?? null);

    let position = requestedPosition;
    if (!position) {
      const [last] = await tx
        .select({ position: tasks.position })
        .from(tasks)
        .where(and(eq(tasks.projectId, id), isNull(tasks.archivedAt)))
        .orderBy(desc(tasks.position))
        .limit(1);
      position = generateKeyBetween(last?.position ?? null, null);
    }

    const descPair = resolveDescriptionPair(values.description, rawDescriptionDoc);

    const [task] = await tx
      .insert(tasks)
      .values({
        ...values,
        ...descPair,
        ...(options.stage && { stage: options.stage }),
        ...(options.internal && { internal: true }),
        position,
        projectId: id,
        assigneeId: ownerId,
        createdById: actor.id,
        relatedTaskId,
        ...(clientType && {
          clientType,
          clientNextStep,
          waitingSince: dateIn(businessTimeZone(), new Date()),
        }),
      })
      .returning();
    if (members.length > 0) {
      await tx.insert(taskMembers).values(members.map((staffId) => ({ taskId: task.id, staffId })));
    }
    const due = task.dueDate ? `, due ${formatDate(task.dueDate)}` : "";
    const along = names.length > 0 ? `, with ${names.sort().join(", ")}` : "";
    await recordChange(
      tx,
      actor,
      id,
      `${clientType ? "Client work" : "Task"} added for ${cardOwner.name}: "${task.title}"${due}${along}`,
      undefined,
      task.id,
    );
    const news = await joinProject(tx, id, [ownerId, ...members]);
    if (news.length > 0) await recordChange(tx, actor, id, joined(news), undefined, task.id);
    const [dto] = await selectTasks(tx, eq(tasks.id, task.id), { actor });
    return dto;
  });
  // Work that draws on a brief that is already in starts with what the client said.
  if (clientType && (await syncNewCardBrief(db, created.id))) {
    const [again] = await selectTasks(db, eq(tasks.id, created.id), { actor: await ensureActor(db, actorOrDto) });
    return again ?? created;
  }
  return created;
}

const FIELD_LABELS = {
  title: "Name",
  assigneeId: "Owner",
  stage: "Stage",
  priority: "Priority",
  estimatedHours: "Estimated hours",
  startDate: "Start date",
  dueDate: "End date",
  relatedTaskId: "Part of",
} as const;
type Field = keyof typeof FIELD_LABELS;
/** What editing a card means, as opposed to moving it or changing who is on it. */
const DETAILS: string[] = [
  "title",
  "description",
  "priority",
  "estimatedHours",
  "startDate",
  "dueDate",
  "relatedTaskId",
];
/** On client work, what the client is told. Account management only. */
const TOLD: string[] = ["title", "dueDate"];
const ACCOUNTS_ONLY = "Only account management can change what the client is told";

async function describe(db: Db, changes: RecordChange[]) {
  const staff = await db.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers);
  const people = new Map(staff.map((s) => [s.id, s.name]));
  const related = changes
    .filter((c) => c.field === "relatedTaskId")
    .flatMap((c) => [c.from, c.to])
    .filter((v): v is string => typeof v === "string");
  const found = related.length
    ? (await db.select().from(tasks).where(inArray(tasks.id, related))).map((t) => asClientWork(t))
    : [];
  const named = (ids: string) =>
    ids
      .split(",")
      .map((id) => people.get(id) ?? "unknown")
      .sort()
      .join(", ");
  const show = (field: string, value: RecordChange["from"]) => {
    if (value === null) return "none";
    if (field === "assigneeId") return named(String(value));
    if (field === "stage") return TASK_STAGE_LABELS[value as TaskStage];
    if (field === "priority") return TASK_PRIORITY_LABELS[value as TaskPriority];
    if (field === "startDate" || field === "dueDate") return formatDate(String(value));
    if (field === "relatedTaskId") {
      const match = found.find((d) => d.id === value);
      return match ? workTitle(match) : "unknown";
    }
    return typeof value === "number" ? String(value) : `"${value}"`;
  };
  return changes
    .map((c) => {
      // The text itself is left out of the permanent record, so a mistake in it can be removed.
      if (c.field === "description") return "Description edited";
      if (c.field === "membersAdded") return `Members added: ${named(String(c.to))}`;
      if (c.field === "membersRemoved") return `Members removed: ${named(String(c.from))}`;
      return `${FIELD_LABELS[c.field as Field]} changed from ${show(c.field, c.from)} to ${show(c.field, c.to)}`;
    })
    .join("; ");
}

/** How long it has been someone's move, after a change of stage. */
export function waitingAfter(card: Row, to: TaskStage, today: string) {
  if (whoseMove(to) === "nobody") return null;
  // Moving into or out of internal review, or Ready for Client, starts a fresh clock for its reminder.
  if (to === "review" || card.stage === "review" || to === "ready" || card.stage === "ready") {
    return card.stage === to ? (card.waitingSince ?? today) : today;
  }
  const same = whoseMove(card.stage) === whoseMove(to);
  return same ? (card.waitingSince ?? today) : today;
}

export async function updateTask(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
) {
  const {
    ownerId,
    addMemberIds = [],
    removeMemberIds = [],
    clientType,
    clientNextStep,
    position,
    descriptionDoc: rawDescriptionDoc,
    archived,
    ...values
  } = parse(taskUpdateExtended, input);
  return db.transaction(async (tx) => {
    const actor = await ensureActor(tx, actorOrDto);
    const readWhere = await readableBy(tx, actor);
    // Locked, so two people saving at once cannot record the wrong earlier value.
    const [current] = await tx
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, parseId(id)),
          archived === false ? undefined : isNull(tasks.archivedAt),
          readWhere,
        ),
      )
      .for("update");
    if (!current) throw new AppError(404, "Task not found");
    const members = (await membersOf(tx, [current.id])).get(current.id) ?? [];
    const card = { ownerId: current.assigneeId, members, stage: current.stage };

    const isClient = current.clientType !== null;
    if (!isClient && (clientType || clientNextStep)) {
      throw new AppError(400, NOT_CLIENT_WORK);
    }
    if (isClient && values.relatedTaskId) throw new AppError(400, NOT_A_PART);
    const type = clientType ?? current.clientType;
    // A name that only said the old type follows the new one.
    if (
      clientType &&
      values.title === undefined &&
      current.title === CLIENT_WORK_TYPE_LABELS[current.clientType!]
    ) {
      values.title = CLIENT_WORK_TYPE_LABELS[clientType];
    }

    const descPair = resolveDescriptionPair(values.description, rawDescriptionDoc);
    const next = { ...values, ...descPair, assigneeId: ownerId };
    const changes = diff<Record<Field, unknown>>(
      "task",
      current.id,
      current,
      next,
      Object.keys(FIELD_LABELS) as Field[],
    );
    const told = isClient
      ? diff(
          "task",
          current.id,
          {
            type: current.clientType,
            clientNextStep: current.clientNextStep,
          },
          { type: clientType, clientNextStep },
          ["type", "clientNextStep"],
        )
      : [];
    const change = (field: string, from: string | null, to: string | null) =>
      changes.push({ entity: "task", entityId: current.id, field, from, to });
    if (
      (descPair.description !== undefined && descPair.description !== current.description) ||
      (descPair.descriptionDoc !== undefined &&
        JSON.stringify(descPair.descriptionDoc) !== JSON.stringify(current.descriptionDoc))
    ) {
      change("description", null, null);
    }

    if (isClient && !can(actor, "client_comms.write")) {
      if (told.length > 0 || changes.some((c) => TOLD.includes(c.field))) {
        throw new AppError(403, ACCOUNTS_ONLY);
      }
    }
    if (changes.some((c) => DETAILS.includes(c.field)) && !canEditCard(actor, card)) {
      throw new AppError(403, "Only account management, or a department head who owns it, can edit a card");
    }
    const newOwner = ownerId !== undefined && ownerId !== current.assigneeId ? ownerId : null;
    if (newOwner) {
      const person = await requireActiveStaff(tx, newOwner);
      if (!canGiveCard(actor, card, person)) throw new AppError(403, NOT_YOURS_TO_GIVE);
    }
    const to = values.stage !== undefined && values.stage !== current.stage ? values.stage : null;
    if (to) {
      const refusal = isClient
        ? clientMoveRefusal(actor, card, to)
        : moveRefusal(actor, card, to);
      if (refusal) throw new AppError(403, refusal);
    }

    const positionChanged = position !== undefined && position !== current.position;
    if (positionChanged) {
      const canReorder =
        canEditCard(actor, card) ||
        card.ownerId === actor.id ||
        members.some((m) => m.id === actor.id);
      if (!canReorder) {
        throw new AppError(403, "Only people on this card or managers can reorder it");
      }
    }

    const archiveChanged =
      archived !== undefined && archived !== (current.archivedAt !== null);
    if (archiveChanged && !canArchiveCard(actor, card)) {
      throw new AppError(403, "Only account management, or a department head who owns it, can archive a card");
    }

    const ownerAfter = newOwner ?? current.assigneeId;
    const isMember = (staffId: string) => members.some((m) => m.id === staffId);
    const adding = [...new Set(addMemberIds)].filter((m) => !isMember(m) && m !== ownerAfter);
    const removing = [...new Set(removeMemberIds)].filter(isMember);
    for (const memberId of [...adding, ...removing]) {
      const [person] = await tx.select().from(staffUsers).where(eq(staffUsers.id, memberId));
      if (!person) throw new AppError(400, "That person is not a staff member");
      if (!canChangeMember(actor, card, person)) throw new AppError(403, NOT_YOURS_TO_ADD);
      if (adding.includes(memberId)) await requireActiveStaff(tx, memberId);
    }
    // A head who hands their card on stays on it, to follow the work.
    if (newOwner && !canChangeOwner(actor) && !isMember(actor.id)) adding.push(actor.id);
    // Someone made the owner is no longer listed as a member too.
    if (newOwner && isMember(newOwner) && !removing.includes(newOwner)) removing.push(newOwner);
    if (adding.length > 0) change("membersAdded", null, adding.join(","));
    if (removing.length > 0) change("membersRemoved", removing.join(","), null);
    if (changes.length === 0 && told.length === 0 && !positionChanged && !archiveChanged) {
      const [dto] = await selectTasks(tx, eq(tasks.id, current.id), {
        actor,
        includeArchived: current.archivedAt !== null,
      });
      return dto;
    }

    checkDates(
      values.startDate === undefined ? current.startDate : values.startDate,
      values.dueDate === undefined ? current.dueDate : values.dueDate,
    );
    if (next.relatedTaskId !== undefined && next.relatedTaskId !== current.relatedTaskId) {
      await checkRelated(tx, current.projectId, next.relatedTaskId);
    }
    if (isClient && (clientType || values.title !== undefined)) {
      checkName(type!, nameIn(type!, values.title ?? current.title));
    }

    // What we asked the client for is spent once the work is ours again.
    const answered =
      isClient &&
      current.stage === "waiting" &&
      (to === "todo" || to === "in_progress" || to === "review" || to === "revisions");
    await tx
      .update(tasks)
      .set({
        ...next,
        ...(positionChanged ? { position } : {}),
        ...(archiveChanged
          ? archived
            ? { archivedAt: new Date(), archivedById: actor.id }
            : { archivedAt: null, archivedById: null }
          : {}),
        ...(isClient && {
          clientType: clientType ?? undefined,
          clientNextStep: clientNextStep === undefined && answered ? null : clientNextStep,
          ...(to && {
            waitingSince: waitingAfter(current, to, dateIn(businessTimeZone(), new Date())),
          }),
        }),
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, current.id));
    if (removing.length > 0) {
      await tx
        .delete(taskMembers)
        .where(and(eq(taskMembers.taskId, current.id), inArray(taskMembers.staffId, removing)));
    }
    if (adding.length > 0) {
      await tx.insert(taskMembers).values(adding.map((staffId) => ({ taskId: current.id, staffId })));
    }
    if (changes.length > 0) {
      await recordChange(
        tx,
        actor,
        current.projectId,
        `Task "${current.title}": ${await describe(tx, changes)}`,
        changes,
        current.id,
      );
    }
    if (archiveChanged) {
      await recordChange(
        tx,
        actor,
        current.projectId,
        `Task "${current.title}" ${archived ? "archived" : "restored"}`,
        undefined,
        current.id,
      );
    }
    // Kept off the card's own activity, which people working on it can read.
    if (told.length > 0) {
      await recordChange(
        tx,
        actor,
        current.projectId,
        `${workTitle(asClientWork(current))}: ${await describeChanges(tx, told)}`,
        told,
      );
    }
    const news = await joinProject(tx, current.projectId, [...adding, ...(newOwner ? [newOwner] : [])]);
    if (news.length > 0) {
      await recordChange(tx, actor, current.projectId, joined(news), undefined, current.id);
    }
    const [dto] = await selectTasks(tx, eq(tasks.id, current.id), {
      actor,
      includeArchived: archived === true || (archiveChanged ? false : current.archivedAt !== null),
    });
    return dto;
  });
}

/**
 * Atomically updates multiple tasks using sorted `FOR UPDATE` locks to prevent
 * deadlocks. Validates all stage-gate and permission rules before writing.
 */
export async function bulkUpdateTasks(
  db: Db,
  actorOrDto: Actor | StaffDto,
  input: unknown,
): Promise<TaskWithMetaDto[]> {
  const {
    taskIds,
    stage,
    ownerId,
    priority,
    dueDate,
    archived,
    addMemberIds = [],
    removeMemberIds = [],
  } = parse(bulkTaskAction, input);
  const sortedIds = [...new Set(taskIds)].sort();

  return db.transaction(async (tx) => {
    const actor = await ensureActor(tx, actorOrDto);
    const readWhere = await readableBy(tx, actor);

    const rows = await tx
      .select()
      .from(tasks)
      .where(
        and(
          inArray(tasks.id, sortedIds),
          archived === false ? undefined : isNull(tasks.archivedAt),
          readWhere,
        ),
      )
      .orderBy(asc(tasks.id))
      .for("update");

    if (rows.length !== sortedIds.length) {
      throw new AppError(404, "One or more tasks were not found");
    }

    const ownerPerson = ownerId === undefined ? null : await requireActiveStaff(tx, ownerId);

    const memberPeople = new Map<string, { id: string; reportsToId: string | null }>();
    for (const mId of [...new Set([...addMemberIds, ...removeMemberIds])]) {
      const [person] = await tx
        .select({ id: staffUsers.id, reportsToId: staffUsers.reportsToId })
        .from(staffUsers)
        .where(eq(staffUsers.id, mId));
      if (!person) throw new AppError(400, "That person is not a staff member");
      if (addMemberIds.includes(mId)) await requireActiveStaff(tx, mId);
      memberPeople.set(mId, person);
    }

    const existingMembers = await membersOf(tx, sortedIds);
    const today = dateIn(businessTimeZone(), new Date());

    const planned: Array<{
      current: Row;
      updates: Partial<typeof tasks.$inferInsert>;
      changes: RecordChange[];
      told: RecordChange[];
      adding: string[];
      removing: string[];
      archiveChanged: boolean;
    }> = [];

    for (const current of rows) {
      const members = existingMembers.get(current.id) ?? [];
      const card = { ownerId: current.assigneeId, members, stage: current.stage };
      const isClient = current.clientType !== null;
      const changes: RecordChange[] = [];
      const told: RecordChange[] = [];
      const updates: Partial<typeof tasks.$inferInsert> = {};

      if (stage !== undefined && stage !== current.stage) {
        const refusal = isClient
          ? clientMoveRefusal(actor, card, stage)
          : moveRefusal(actor, card, stage);
        if (refusal) throw new AppError(403, refusal);
        updates.stage = stage;
        changes.push({ entity: "task", entityId: current.id, field: "stage", from: current.stage, to: stage });
        if (isClient) {
          updates.waitingSince = waitingAfter(current, stage, today);
          if (current.stage === "waiting" && (stage === "todo" || stage === "in_progress" || stage === "review" || stage === "revisions")) {
            updates.clientNextStep = null;
          }
        }
      }

      const newOwner = ownerId !== undefined && ownerId !== current.assigneeId ? ownerId : null;
      if (newOwner) {
        if (!canGiveCard(actor, card, ownerPerson!)) throw new AppError(403, NOT_YOURS_TO_GIVE);
        updates.assigneeId = newOwner;
        changes.push({ entity: "task", entityId: current.id, field: "assigneeId", from: current.assigneeId, to: newOwner });
      }

      if (priority !== undefined && priority !== current.priority) {
        if (!canEditCard(actor, card)) {
          throw new AppError(403, "Only account management, or a department head who owns it, can edit a card");
        }
        updates.priority = priority;
        changes.push({ entity: "task", entityId: current.id, field: "priority", from: current.priority, to: priority });
      }

      if (dueDate !== undefined && dueDate !== current.dueDate) {
        if (!canEditCard(actor, card)) {
          throw new AppError(403, "Only account management, or a department head who owns it, can edit a card");
        }
        if (isClient && !can(actor, "client_comms.write")) {
          throw new AppError(403, ACCOUNTS_ONLY);
        }
        checkDates(current.startDate, dueDate);
        updates.dueDate = dueDate;
        changes.push({ entity: "task", entityId: current.id, field: "dueDate", from: current.dueDate, to: dueDate });
      }

      const archiveChanged = archived !== undefined && archived !== (current.archivedAt !== null);
      if (archiveChanged) {
        if (!canArchiveCard(actor, card)) {
          throw new AppError(403, "Only account management, or a department head who owns it, can archive a card");
        }
        updates.archivedAt = archived ? new Date() : null;
        updates.archivedById = archived ? actor.id : null;
      }

      const ownerAfter = newOwner ?? current.assigneeId;
      const isMember = (staffId: string) => members.some((m) => m.id === staffId);
      const adding = [...new Set(addMemberIds)].filter((m) => !isMember(m) && m !== ownerAfter);
      const removing = [...new Set(removeMemberIds)].filter(isMember);
      for (const mId of [...adding, ...removing]) {
        const person = memberPeople.get(mId)!;
        if (!canChangeMember(actor, card, person)) throw new AppError(403, NOT_YOURS_TO_ADD);
      }
      if (newOwner && !canChangeOwner(actor) && !isMember(actor.id)) adding.push(actor.id);
      if (newOwner && isMember(newOwner) && !removing.includes(newOwner)) removing.push(newOwner);
      if (adding.length > 0) {
        changes.push({ entity: "task", entityId: current.id, field: "membersAdded", from: null, to: adding.join(",") });
      }
      if (removing.length > 0) {
        changes.push({ entity: "task", entityId: current.id, field: "membersRemoved", from: removing.join(","), to: null });
      }

      planned.push({ current, updates, changes, told, adding, removing, archiveChanged });
    }

    for (const plan of planned) {
      const { current, updates, changes, adding, removing, archiveChanged } = plan;
      if (Object.keys(updates).length > 0) {
        await tx
          .update(tasks)
          .set({ ...updates, updatedAt: new Date() })
          .where(eq(tasks.id, current.id));
      }
      if (removing.length > 0) {
        await tx
          .delete(taskMembers)
          .where(and(eq(taskMembers.taskId, current.id), inArray(taskMembers.staffId, removing)));
      }
      if (adding.length > 0) {
        await tx.insert(taskMembers).values(adding.map((staffId) => ({ taskId: current.id, staffId })));
      }
      if (changes.length > 0) {
        await recordChange(
          tx,
          actor,
          current.projectId,
          `Task "${current.title}": ${await describe(tx, changes)}`,
          changes,
          current.id,
        );
      }
      if (archiveChanged) {
        await recordChange(
          tx,
          actor,
          current.projectId,
          `Task "${current.title}" ${archived ? "archived" : "restored"}`,
          undefined,
          current.id,
        );
      }
      const joinIds = [...adding, ...(updates.assigneeId ? [updates.assigneeId] : [])];
      if (joinIds.length > 0) {
        const news = await joinProject(tx, current.projectId, joinIds);
        if (news.length > 0) {
          await recordChange(tx, actor, current.projectId, joined(news), undefined, current.id);
        }
      }
    }

    return selectTasks(tx, inArray(tasks.id, sortedIds), {
      actor,
      includeArchived: archived === true,
    });
  });
}
