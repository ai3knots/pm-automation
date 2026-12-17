// Client work is a task the client hears about. This reads it as the client is told
// it: a status and who has the next move. Tasks add and edit it.
import { and, asc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import { clients, projects, type RecordChange, staffUsers, tasks } from "../db/schema";
import { type ClientStatus, clientStatus, whoseMove } from "../lib/client-task";
import { dateIn, formatDate } from "../lib/dates";
import {
  type ClientSafeWorkDto,
  CLIENT_STATUS_LABELS,
  CLIENT_WORK_TYPE_LABELS,
  type ClientWorkType,
  type ClientWorkDto,
  type WaitingOn,
  WAITING_ON_LABELS,
} from "../lib/domain";
import type { TaskStage } from "../lib/task-board";
import { AppError } from "./errors";
import { businessTimeZone } from "./time-zone";
import { parseId } from "./validation";
import { compareUrgency, isOverdue } from "./urgency";

export const isClientWork = isNotNull(tasks.clientType);

/** A task keeps a name of its own only when it says more than its type does. */
export const nameIn = (type: ClientWorkType, title: string) =>
  title === CLIENT_WORK_TYPE_LABELS[type] ? null : title;

export type ClientWorkRow = {
  id: string;
  projectId: string;
  type: ClientWorkType;
  name: string | null;
  status: ClientStatus;
  waitingOn: WaitingOn;
  dueDate: string | null;
  clientNextStep: string | null;
  ownerId: string | null;
  waitingSince: string | null;
  stage: TaskStage;
  createdAt: Date;
};

export function asClientWork(task: typeof tasks.$inferSelect): ClientWorkRow {
  const type = task.clientType!;
  return {
    id: task.id,
    projectId: task.projectId,
    type,
    name: nameIn(type, task.title),
    status: clientStatus(task.stage),
    waitingOn: whoseMove(task.stage),
    dueDate: task.dueDate,
    clientNextStep: task.clientNextStep,
    ownerId: task.assigneeId,
    waitingSince: task.waitingSince,
    stage: task.stage,
    createdAt: task.createdAt,
  };
}

const owner = alias(staffUsers, "owner");

function selectClientWork(db: Db) {
  return db
    .select({
      task: tasks,
      clientName: clients.name,
      ownerName: owner.name,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .innerJoin(owner, eq(tasks.assigneeId, owner.id))
    .$dynamic();
}

function toDto(
  { task, ...names }: Awaited<ReturnType<typeof selectClientWork>>[number],
  today: string,
): ClientWorkDto {
  const d = asClientWork(task);
  const cancelled = d.stage === "cancelled";
  // Who has the next move: the client, or on the team side the task's owner.
  const ownerName = {
    client: names.clientName,
    team: names.ownerName,
    nobody: null,
  }[d.waitingOn];
  return {
    id: d.id,
    projectId: d.projectId,
    type: d.type,
    name: d.name,
    status: d.status,
    waitingOn: d.waitingOn,
    ownerName,
    waitingSince: d.waitingSince,
    dueDate: d.dueDate,
    clientNextStep: d.clientNextStep,
    overdue: !cancelled && isOverdue(d, today),
    ownerId: d.ownerId,
    cancelled,
  };
}

/** Copies only the fields a client may hear. New internal fields stay out unless added here. */
export function clientSafe(d: ClientWorkDto): ClientSafeWorkDto {
  return {
    id: d.id,
    projectId: d.projectId,
    type: d.type,
    name: d.name,
    status: d.status,
    waitingOn: d.waitingOn,
    ownerName: d.ownerName,
    waitingSince: d.waitingSince,
    dueDate: d.dueDate,
    clientNextStep: d.clientNextStep,
    overdue: d.overdue,
  };
}

const todayAt = (now: Date) => dateIn(businessTimeZone(), now);

/** For staff. Cancelled work is included only when asked for. */
export async function listClientWork(
  db: Db,
  projectIds: string | string[],
  { now = new Date(), includeCancelled = false } = {},
) {
  const ids = [projectIds].flat().map(parseId);
  if (ids.length === 0) return [];
  const rows = await selectClientWork(db)
    .where(
      and(
        inArray(tasks.projectId, ids),
        isClientWork,
        isNull(tasks.archivedAt),
        isNull(projects.archivedAt),
        includeCancelled ? undefined : ne(tasks.stage, "cancelled"),
      ),
    )
    .orderBy(asc(tasks.clientType), asc(tasks.createdAt));
  const today = todayAt(now);
  return rows.map((row) => toDto(row, today));
}

export async function getClientWork(db: Db, id: string) {
  const [row] = await selectClientWork(db).where(
    and(
      eq(tasks.id, parseId(id)),
      isClientWork,
      isNull(tasks.archivedAt),
      isNull(projects.archivedAt),
    ),
  );
  if (!row) throw new AppError(404, "Client work not found");
  return toDto(row, todayAt(new Date()));
}

/** Unapproved client work someone is waiting on, most urgent first. */
export function blockers<T extends ClientWorkDto>(list: T[]) {
  return list
    .filter((d) => !d.cancelled && d.status !== "approved" && d.waitingOn !== "nobody")
    .sort(compareUrgency);
}

export function checkName(type: ClientWorkType, name: string | null | undefined) {
  if (type === "other" && !name) {
    throw new AppError(400, "Give this work a name the client would recognise");
  }
}

const FIELD_LABELS = {
  type: "Type",
  status: "Status",
  waitingOn: "Waiting on",
  waitingSince: "Waiting since",
  dueDate: "Due date",
  clientNextStep: "Client next step",
} as const;

export async function describeChanges(_db: Db, changes: RecordChange[]) {
  const format = (field: string, value: RecordChange["from"]) => {
    if (value === null) return "none";
    switch (field) {
      case "type":
        return CLIENT_WORK_TYPE_LABELS[value as ClientWorkType];
      case "status":
        return CLIENT_STATUS_LABELS[value as ClientStatus];
      case "waitingOn":
        return WAITING_ON_LABELS[value as WaitingOn];
      case "dueDate":
      case "waitingSince":
        return formatDate(String(value));
      case "clientNextStep":
        return `"${value}"`;
      default:
        return String(value);
    }
  };
  return changes
    .map((c) => {
      const label = FIELD_LABELS[c.field as keyof typeof FIELD_LABELS];
      return `${label} changed from ${format(c.field, c.from)} to ${format(c.field, c.to)}`;
    })
    .join("; ");
}
