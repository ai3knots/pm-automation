// Client work is a task the client hears about. This reads it as the client is told
// it: a status, who has the next move, versions and rounds. Tasks add and edit it.
import { and, asc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  clients,
  projectPlans,
  projects,
  type RecordChange,
  staffUsers,
  tasks,
} from "../db/schema";
import { type ClientStatus, clientStatus, whoseMove } from "../lib/client-task";
import { dateIn, formatDate } from "../lib/dates";
import {
  type ClientSafeWorkDto,
  CLIENT_STATUS_LABELS,
  CLIENT_WORK_TYPE_LABELS,
  type ClientWorkType,
  type ReviewKind,
  REVISION_PATH_LABELS,
  type RevisionPath,
  type ClientWorkDto,
  type WaitingOn,
  WAITING_ON_LABELS,
} from "../lib/domain";
import type { TaskStage } from "../lib/task-board";
import { AppError } from "./errors";
import { currentVersionEvents, reviewState } from "./review-state";
import { roundSummaries } from "./round-state";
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
  version: number;
  status: ClientStatus;
  waitingOn: WaitingOn;
  dueDate: string | null;
  clientNextStep: string | null;
  /** The task's description. Staff only. */
  internalNextStep: string | null;
  ownerId: string | null;
  planId: string | null;
  revisionPath: RevisionPath | null;
  waitingSince: string | null;
  archivedAt: Date | null;
  stage: TaskStage;
  resumeStage: TaskStage | null;
  createdAt: Date;
};

/** `events` are those on the task's current version. */
export function asClientWork(
  task: typeof tasks.$inferSelect,
  events: ReviewKind[] = [],
): ClientWorkRow {
  const type = task.clientType!;
  // A cancelled one reads as it did before.
  const shown = task.stage === "cancelled" ? (task.resumeStage ?? "in_progress") : task.stage;
  return {
    id: task.id,
    projectId: task.projectId,
    type,
    name: nameIn(type, task.title),
    version: task.version!,
    status: clientStatus(task.stage, events, task.resumeStage),
    waitingOn: whoseMove(shown),
    dueDate: task.dueDate,
    clientNextStep: task.clientNextStep,
    internalNextStep: task.description,
    ownerId: task.assigneeId,
    planId: task.planId,
    revisionPath: task.revisionPath,
    waitingSince: task.waitingSince,
    archivedAt: task.stage === "cancelled" ? task.updatedAt : null,
    stage: task.stage,
    resumeStage: task.resumeStage,
    createdAt: task.createdAt,
  };
}

const owner = alias(staffUsers, "owner");
const pm = alias(staffUsers, "pm");

function selectClientWork(db: Db) {
  return db
    .select({
      task: tasks,
      clientName: clients.name,
      ownerName: owner.name,
      pmName: pm.name,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .innerJoin(owner, eq(tasks.assigneeId, owner.id))
    .leftJoin(pm, eq(projects.pmId, pm.id))
    .$dynamic();
}

function toDto(
  { task, ...names }: Awaited<ReturnType<typeof selectClientWork>>[number],
  today: string,
  events: Awaited<ReturnType<typeof currentVersionEvents>>,
  rounds: Awaited<ReturnType<typeof roundSummaries>>,
): ClientWorkDto {
  const d = asClientWork(task, events.get(task.id));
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
    version: d.version,
    status: d.status,
    waitingOn: d.waitingOn,
    ownerName,
    waitingSince: d.waitingSince,
    dueDate: d.dueDate,
    clientNextStep: d.clientNextStep,
    overdue: isOverdue(d, today),
    ownerId: d.ownerId,
    internalNextStep: d.internalNextStep,
    archived: d.archivedAt !== null,
    review: reviewState(d.status, events.get(d.id)),
    planId: d.planId,
    revisionPath: d.revisionPath,
    rounds: rounds.get(d.id)!,
  };
}

/** Copies only the fields a client may hear. New internal fields stay out unless added here. */
export function clientSafe(d: ClientWorkDto): ClientSafeWorkDto {
  return {
    id: d.id,
    projectId: d.projectId,
    type: d.type,
    name: d.name,
    version: d.version,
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
  { now = new Date(), includeArchived = false } = {},
) {
  const ids = [projectIds].flat().map(parseId);
  if (ids.length === 0) return [];
  const rows = await selectClientWork(db)
    .where(
      and(
        inArray(tasks.projectId, ids),
        isClientWork,
        includeArchived ? undefined : ne(tasks.stage, "cancelled"),
      ),
    )
    .orderBy(asc(tasks.clientType), asc(tasks.version), asc(tasks.createdAt));
  const today = todayAt(now);
  const found = rows.map((row) => row.task.id);
  const events = await currentVersionEvents(db, found);
  const rounds = await roundSummaries(db, found);
  return rows.map((row) => toDto(row, today, events, rounds));
}

export async function getClientWork(db: Db, id: string) {
  const [row] = await selectClientWork(db).where(and(eq(tasks.id, parseId(id)), isClientWork));
  if (!row) throw new AppError(404, "Client work not found");
  const events = await currentVersionEvents(db, [row.task.id]);
  const rounds = await roundSummaries(db, [row.task.id]);
  return toDto(row, todayAt(new Date()), events, rounds);
}

/** Client work can only be covered by a purchase that stands, on its own project. */
export async function checkPlan(db: Db, projectId: string, planId: string) {
  const [plan] = await db.select().from(projectPlans).where(eq(projectPlans.id, planId));
  if (plan?.projectId !== projectId || plan.status === "cancelled") {
    throw new AppError(400, "That is not a current purchase on this project");
  }
}

/** Unapproved client work someone is waiting on, most urgent first. */
export function blockers<T extends ClientWorkDto>(list: T[]) {
  return list
    .filter((d) => !d.archived && d.status !== "approved" && d.waitingOn !== "nobody")
    .sort(compareUrgency);
}

export function checkName(type: ClientWorkType, name: string | null | undefined) {
  if (type === "other" && !name) {
    throw new AppError(400, "Give this work a name the client would recognise");
  }
}

const FIELD_LABELS = {
  type: "Type",
  version: "Version",
  status: "Status",
  waitingOn: "Waiting on",
  waitingSince: "Waiting since",
  dueDate: "Due date",
  clientNextStep: "Client next step",
  internalNextStep: "Internal next step",
  planId: "Covered by purchase",
  revisionPath: "Revision path",
} as const;

export async function describeChanges(db: Db, changes: RecordChange[]) {
  const planIds = changes
    .filter((c) => c.field === "planId")
    .flatMap((c) => [c.from, c.to])
    .filter((v): v is string => typeof v === "string");
  const plans = planIds.length
    ? await db.select().from(projectPlans).where(inArray(projectPlans.id, planIds))
    : [];
  const format = (field: string, value: RecordChange["from"]) => {
    if (value === null) return "none";
    switch (field) {
      case "planId":
        return plans.find((p) => p.id === value)?.name ?? "unknown";
      case "revisionPath":
        return REVISION_PATH_LABELS[value as RevisionPath];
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
      case "internalNextStep":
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

/** Locked, so two people saving at once cannot record the wrong earlier value. */
export async function lockClientWork(db: Db, id: string) {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, parseId(id)), isClientWork))
    .for("update");
  if (!task) throw new AppError(404, "Client work not found");
  const events = await currentVersionEvents(db, [task.id]);
  return asClientWork(task, events.get(task.id));
}

