// Task cards: staff work, and client-facing cards, which are the client work
// itself. A client-facing card moves only as client-task.ts allows, whoever asks.
import { and, asc, eq, exists, inArray, isNull, ne, notInArray, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  projectMembers,
  projects,
  type RecordChange,
  staffUsers,
  taskMembers,
  tasks,
} from "../db/schema";
import { clientMoveRefusal, whoseMove } from "../lib/client-task";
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
import { managesAccounts } from "../lib/roles";
import {
  canChangeMember,
  canChangeOwner,
  canCreateCard,
  canEditCard,
  CLOSED_STAGES,
  isClosedStage,
  isDepartmentHead,
  moveRefusal,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STAGE_LABELS,
  type TaskPriority,
  type TaskStage,
} from "../lib/task-board";
import { requireActiveStaff } from "./assignees";
import {
  asClientWork,
  checkName,
  describeChanges,
  isClientWork,
  nameIn,
} from "./client-tasks";
import { AppError } from "./errors";
import { isProjectMember, joined, joinProject, requireProjectView } from "./project-access";
import { businessTimeZone } from "./time-zone";
import { diff, recordChange } from "./timeline";
import { compareUrgency, isOverdue } from "./urgency";
import { parse, parseId, taskCreate, taskUpdate } from "./validation";

const owner = alias(staffUsers, "card_owner");
const maker = alias(staffUsers, "card_maker");

/** The owner or one of the members. */
function isTheirs(db: Db, staffId: string) {
  return or(
    eq(tasks.assigneeId, staffId),
    exists(
      db
        .select({ id: taskMembers.staffId })
        .from(taskMembers)
        .where(and(eq(taskMembers.taskId, tasks.id), eq(taskMembers.staffId, staffId))),
    ),
  );
}

/**
 * The cards someone may read: all of them for account management. Others see the
 * cards of their projects, apart from those a voice agent made, which may quote
 * the client, unless the card is theirs.
 */
export function readableBy(db: Db, staff: StaffDto): SQL | undefined {
  if (managesAccounts(staff.role)) return undefined;
  return and(
    exists(
      db
        .select({ id: projectMembers.staffId })
        .from(projectMembers)
        .where(
          and(eq(projectMembers.projectId, tasks.projectId), eq(projectMembers.staffId, staff.id)),
        ),
    ),
    or(isNull(tasks.agentSessionId), isTheirs(db, staff.id)),
  );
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

type Row = typeof tasks.$inferSelect;

/** What a client-facing card carries for the board. */
function clientCardOf(task: Row, manages: boolean): ClientCardDto | null {
  if (!task.clientType) return null;
  return {
    type: task.clientType,
    told: manages ? { nextStep: task.clientNextStep } : null,
  };
}

export async function selectTasks(
  db: Db,
  where: SQL | undefined,
  { actor, now = new Date() }: { actor?: StaffDto; now?: Date } = {},
): Promise<TaskDto[]> {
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
    .where(where)
    .orderBy(asc(tasks.createdAt));
  const members = await membersOf(
    db,
    rows.map((row) => row.task.id),
  );
  const today = dateIn(businessTimeZone(), now);
  const manages = actor !== undefined && managesAccounts(actor.role);
  return rows.map(({ task, bookTitle, ownerName, createdByName }) => ({
    id: task.id,
    projectId: task.projectId,
    bookTitle,
    title: task.title,
    description: task.description,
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

export async function listProjectTasks(db: Db, actor: StaffDto, projectId: string) {
  const id = await requireProjectView(db, actor, projectId);
  const found = await selectTasks(db, and(eq(tasks.projectId, id), readableBy(db, actor)), { actor });
  return found.sort(compareCards);
}

/** A card this person may read, as it is stored. To anyone else it does not exist. */
export async function requireCard(db: Db, actor: StaffDto, taskId: string) {
  const [card] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, parseId(taskId)), readableBy(db, actor)));
  if (!card) throw new AppError(404, "Task not found");
  return card;
}

/** Everyone who may read this card, which is who may be called on in a comment on it. */
export async function readersOf(db: Db, card: typeof tasks.$inferSelect): Promise<PersonRef[]> {
  const staff = await db
    .select({ id: staffUsers.id, name: staffUsers.name, role: staffUsers.role })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true))
    .orderBy(asc(staffUsers.name), asc(staffUsers.id));
  const onProject = new Set(
    (
      await db
        .select({ staffId: projectMembers.staffId })
        .from(projectMembers)
        .where(eq(projectMembers.projectId, card.projectId))
    ).map((m) => m.staffId),
  );
  const onCard = new Set([
    card.assigneeId,
    ...((await membersOf(db, [card.id])).get(card.id) ?? []).map((m) => m.id),
  ]);
  return staff
    .filter(
      (s) =>
        managesAccounts(s.role) ||
        // The same rule as readableBy, asked about someone else.
        (onProject.has(s.id) && (card.agentSessionId === null || onCard.has(s.id))),
    )
    .map(({ id, name }) => ({ id, name }));
}

const unfinished = notInArray(tasks.stage, [...CLOSED_STAGES]);

/** Unfinished cards this person owns or is a member of. */
export async function listOpenTasksFor(db: Db, staffId: string, now = new Date()) {
  return (await selectTasks(db, and(isTheirs(db, staffId), unfinished), { now })).sort(compareCards);
}

/** Unfinished cards by project, whoever they belong to. */
export async function listOpenTasks(db: Db) {
  return db.select({ projectId: tasks.projectId }).from(tasks).where(unfinished);
}

const activeStaff = (db: Db) =>
  db
    .select({ id: staffUsers.id, name: staffUsers.name, reportsToId: staffUsers.reportsToId })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true))
    .orderBy(asc(staffUsers.name), asc(staffUsers.id));

export async function getCardOptions(
  db: Db,
  actor: StaffDto,
  projectId: string,
): Promise<CardOptionsDto> {
  const id = await requireProjectView(db, actor, projectId);
  const everyone = managesAccounts(actor.role);
  const head = isDepartmentHead(actor.role);
  const staff = await activeStaff(db);
  const ref = ({ id, name }: PersonRef) => ({ id, name });
  const related = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, id), isClientWork, ne(tasks.stage, "cancelled")))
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
    .where(and(eq(tasks.id, relatedTaskId), isClientWork));
  if (found?.projectId !== projectId) {
    throw new AppError(400, "That client work is not on this project");
  }
}

const NOT_CLIENT_WORK = "Only client work has a type or a next step for the client";
const NOT_A_PART = "Client work cannot be part of other client work";

const NOT_YOURS_TO_ADD = "You can only add or remove people who report to you, on your own cards";

export async function createTask(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const {
    ownerId = actor.id,
    memberIds = [],
    relatedTaskId,
    clientType,
    clientNextStep,
    ...values
  } = parse(taskCreate, input);
  return db.transaction(async (tx) => {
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
      if (!managesAccounts(actor.role)) {
        throw new AppError(403, "Only account management can add client work");
      }
      if (relatedTaskId) throw new AppError(400, NOT_A_PART);
      checkName(clientType, nameIn(clientType, values.title));
    } else if (clientNextStep) {
      throw new AppError(400, NOT_CLIENT_WORK);
    }
    await checkRelated(tx, id, relatedTaskId ?? null);

    const [task] = await tx
      .insert(tasks)
      .values({
        ...values,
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
function waitingAfter(card: Row, to: TaskStage, today: string) {
  if (whoseMove(to) === "nobody") return null;
  // Moving into or out of internal review starts a fresh clock for the 1-day PM review reminder.
  if (to === "review" || card.stage === "review") {
    return card.stage === to ? (card.waitingSince ?? today) : today;
  }
  const same = whoseMove(card.stage) === whoseMove(to);
  return same ? (card.waitingSince ?? today) : today;
}

export async function updateTask(db: Db, actor: StaffDto, id: string, input: unknown) {
  const {
    ownerId,
    addMemberIds = [],
    removeMemberIds = [],
    clientType,
    clientNextStep,
    ...values
  } = parse(taskUpdate, input);
  return db.transaction(async (tx) => {
    // Locked, so two people saving at once cannot record the wrong earlier value.
    const [current] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, parseId(id)), readableBy(tx, actor)))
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

    const next = { ...values, assigneeId: ownerId };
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
    if (values.description !== undefined && values.description !== current.description) {
      change("description", null, null);
    }

    if (isClient && !managesAccounts(actor.role)) {
      if (told.length > 0 || changes.some((c) => TOLD.includes(c.field))) {
        throw new AppError(403, ACCOUNTS_ONLY);
      }
    }
    if (changes.some((c) => DETAILS.includes(c.field)) && !canEditCard(actor, card)) {
      throw new AppError(403, "Only account management, or a department head who owns it, can edit a card");
    }
    const newOwner = ownerId !== undefined && ownerId !== current.assigneeId ? ownerId : null;
    if (newOwner) {
      if (!canChangeOwner(actor)) {
        throw new AppError(403, "Only account management can change a card’s owner");
      }
      await requireActiveStaff(tx, newOwner);
    }
    const to = values.stage !== undefined && values.stage !== current.stage ? values.stage : null;
    if (to) {
      const refusal = isClient
        ? clientMoveRefusal(actor, card, to)
        : moveRefusal(actor, card, to);
      if (refusal) throw new AppError(403, refusal);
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
    // Someone made the owner is no longer listed as a member too.
    if (newOwner && isMember(newOwner) && !removing.includes(newOwner)) removing.push(newOwner);
    if (adding.length > 0) change("membersAdded", null, adding.join(","));
    if (removing.length > 0) change("membersRemoved", removing.join(","), null);
    if (changes.length === 0 && told.length === 0) {
      const [dto] = await selectTasks(tx, eq(tasks.id, current.id), { actor });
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
      (to === "todo" || to === "in_progress" || to === "review");
    await tx
      .update(tasks)
      .set({
        ...next,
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
    const [dto] = await selectTasks(tx, eq(tasks.id, current.id), { actor });
    return dto;
  });
}
