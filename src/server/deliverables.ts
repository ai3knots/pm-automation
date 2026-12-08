// Client work. Each item is a client-facing task; this reads and writes it in the
// shape the deliverable screens and June's information expect.
import { and, asc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  clients,
  deliverableVersions,
  projectPlans,
  projects,
  type RecordChange,
  staffUsers,
  tasks,
} from "../db/schema";
import { type ClientStatus, clientStatus, resumeStageAfter, whoseMove } from "../lib/client-task";
import { dateIn, formatDate } from "../lib/dates";
import {
  type DeliverableDto,
  DELIVERABLE_STATUS_LABELS,
  DELIVERABLE_TYPE_LABELS,
  type DeliverableType,
  deliverableTitle,
  HAND_SET_STATUSES,
  type ReviewKind,
  REVISION_PATH_LABELS,
  type RevisionPath,
  type StaffDeliverableDto,
  type StaffDto,
  type WaitingOn,
  WAITING_ON_LABELS,
} from "../lib/domain";
import type { TaskStage } from "../lib/task-board";
import { requireActiveStaff } from "./assignees";
import { AppError } from "./errors";
import { joined, joinProject } from "./project-access";
import { hasReachedClient } from "./reached-client";
import { currentVersionEvents, isClientDecision, reviewState } from "./review-state";
import { roundSummaries } from "./round-state";
import { businessTimeZone } from "./time-zone";
import { diff, recordChange } from "./timeline";
import {
  deliverableArchive,
  deliverableCreate,
  deliverableUpdate,
  parse,
  parseId,
} from "./validation";
import { compareUrgency, isOverdue } from "./urgency";

export const isClientWork = isNotNull(tasks.clientType);

/** A task keeps a name of its own only when it says more than its type does. */
export const nameIn = (type: DeliverableType, title: string) =>
  title === DELIVERABLE_TYPE_LABELS[type] ? null : title;
const titleFor = (type: DeliverableType, name: string | null) => name ?? DELIVERABLE_TYPE_LABELS[type];

export type DeliverableRow = {
  id: string;
  projectId: string;
  type: DeliverableType;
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
export function asDeliverable(
  task: typeof tasks.$inferSelect,
  events: ReviewKind[] = [],
): DeliverableRow {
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

function selectDeliverables(db: Db) {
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
  { task, ...names }: Awaited<ReturnType<typeof selectDeliverables>>[number],
  today: string,
  events: Awaited<ReturnType<typeof currentVersionEvents>>,
  rounds: Awaited<ReturnType<typeof roundSummaries>>,
): StaffDeliverableDto {
  const d = asDeliverable(task, events.get(task.id));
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
export function clientSafe(d: StaffDeliverableDto): DeliverableDto {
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

/** For staff. Archived deliverables are included only when asked for. */
export async function listDeliverables(
  db: Db,
  projectIds: string | string[],
  { now = new Date(), includeArchived = false } = {},
) {
  const ids = [projectIds].flat().map(parseId);
  if (ids.length === 0) return [];
  const rows = await selectDeliverables(db)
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

export async function getDeliverable(db: Db, id: string) {
  const [row] = await selectDeliverables(db).where(and(eq(tasks.id, parseId(id)), isClientWork));
  if (!row) throw new AppError(404, "Deliverable not found");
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

const FOLLOWS_CLIENT =
  "This follows the client's decision: record it on the card, or start a new version";

/**
 * Review and the client's decisions move a deliverable, not typing. Once it is
 * with the client, its status and who has the next move cannot be edited.
 */
async function checkHandEdit(
  db: Db,
  current: DeliverableRow,
  values: Partial<Pick<DeliverableRow, "status" | "waitingOn">>,
) {
  const status = values.status !== current.status ? values.status : undefined;
  const moves = values.waitingOn !== undefined && values.waitingOn !== current.waitingOn;
  if (!status && !moves) return;
  if (current.status === "with_client" || current.status === "approved") {
    throw new AppError(409, FOLLOWS_CLIENT);
  }
  if (!status) return;
  const events = (await currentVersionEvents(db, [current.id])).get(current.id) ?? [];
  if (events.includes("sent_to_client") || events.some(isClientDecision)) {
    throw new AppError(409, FOLLOWS_CLIENT);
  }
  if (!(HAND_SET_STATUSES as readonly string[]).includes(status)) {
    throw new AppError(400, "That status comes from review and the client's decision");
  }
}

/** The stage that says what a typed status and "waiting on" say, or null for no move. */
async function stageAfterEdit(
  db: Db,
  current: DeliverableRow,
  values: Partial<Pick<DeliverableRow, "status" | "waitingOn">>,
): Promise<TaskStage | null> {
  let status = values.status ?? current.status;
  let waitingOn = values.waitingOn ?? current.waitingOn;
  const restated = status !== current.status;
  if (!restated && waitingOn === current.waitingOn) return null;
  if (current.stage === "review") {
    // Only the review itself takes it out, apart from records made before there was one.
    if (!restated && waitingOn !== "client") return null;
    if ((await currentVersionEvents(db, [current.id])).has(current.id)) {
      throw new AppError(409, "It is in internal review. The PM or an admin returns it from there");
    }
  }
  if (restated && status === "on_hold") return "on_hold";
  // Taken off hold, it is the team's again unless something else was said.
  if (current.status === "on_hold" && restated && waitingOn === "nobody") waitingOn = "team";
  if (status === "on_hold") status = "in_progress";
  if (waitingOn === "client") return "waiting";
  if (status === "not_started") return "todo";
  return waitingOn === "nobody" ? "on_hold" : "in_progress";
}

/** Unapproved deliverables someone is waiting on, most urgent first. */
export function blockers<T extends StaffDeliverableDto>(list: T[]) {
  return list
    .filter((d) => !d.archived && d.status !== "approved" && d.waitingOn !== "nobody")
    .sort(compareUrgency);
}

export function checkName(type: DeliverableType, name: string | null | undefined) {
  if (type === "other" && !name) {
    throw new AppError(400, "Give this work a name the client would recognise");
  }
}

function checkSince(waitingSince: string | null | undefined, today: string) {
  if (waitingSince && waitingSince > today) {
    throw new AppError(400, "Waiting since cannot be in the future");
  }
}

/** Whoever follows up when nobody is named: the project's PM, then its AM. */
async function defaultOwner(db: Db, projectId: string, actor: StaffDto) {
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  return project.pmId ?? project.amId ?? actor.id;
}

/** Whoever follows up a deliverable is on its project. */
async function bringOnto(db: Db, actor: StaffDto, projectId: string, ownerId?: string | null) {
  if (!ownerId) return;
  const news = await joinProject(db, projectId, [ownerId]);
  if (news.length > 0) await recordChange(db, actor, projectId, joined(news));
}

export async function createDeliverable(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(deliverableCreate, input);
  const today = todayAt(new Date());
  checkSince(values.waitingSince, today);
  checkName(values.type, values.name);
  if (values.status && !(HAND_SET_STATUSES as readonly string[]).includes(values.status)) {
    throw new AppError(
      400,
      "Add it as not started or in progress. It reaches the client through internal review",
    );
  }
  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, parseId(projectId)));
    if (!project) throw new AppError(404, "Project not found");
    if (values.ownerId) await requireActiveStaff(tx, values.ownerId);
    if (values.planId) await checkPlan(tx, project.id, values.planId);

    const { type, name = null, status = "not_started", waitingOn, internalNextStep, ownerId } = values;
    const stage: TaskStage =
      status === "on_hold"
        ? "on_hold"
        : waitingOn === "client"
          ? "waiting"
          : status === "not_started"
            ? "todo"
            : waitingOn === "nobody"
              ? "on_hold"
              : "in_progress";
    const [task] = await tx
      .insert(tasks)
      .values({
        projectId: project.id,
        title: titleFor(type, name),
        description: internalNextStep,
        assigneeId: ownerId ?? (await defaultOwner(tx, project.id, actor)),
        createdById: actor.id,
        priority: "medium",
        estimatedHours: 1,
        stage,
        resumeStage: stage === "on_hold" ? "in_progress" : null,
        dueDate: values.dueDate,
        clientType: type,
        clientNextStep: values.clientNextStep,
        version: values.version ?? 1,
        planId: values.planId,
        waitingSince: whoseMove(stage) === "nobody" ? null : (values.waitingSince ?? today),
      })
      .returning();
    const row = asDeliverable(task);
    await tx
      .insert(deliverableVersions)
      .values({ deliverableId: row.id, number: row.version, createdById: actor.id });
    const due = row.dueDate ? formatDate(row.dueDate) : "not confirmed";
    await recordChange(
      tx,
      actor,
      project.id,
      `${deliverableTitle(row)} added: ${DELIVERABLE_STATUS_LABELS[row.status]}, waiting on ${WAITING_ON_LABELS[row.waitingOn]}, due ${due}`,
    );
    await bringOnto(tx, actor, project.id, ownerId);
    return getDeliverable(tx, row.id);
  });
}

const FIELD_LABELS = {
  type: "Type",
  name: "Name",
  version: "Version",
  status: "Status",
  waitingOn: "Waiting on",
  waitingSince: "Waiting since",
  ownerId: "Follow-up owner",
  dueDate: "Due date",
  clientNextStep: "Client next step",
  internalNextStep: "Internal next step",
  planId: "Covered by purchase",
  revisionPath: "Revision path",
} as const;

export async function describeChanges(db: Db, changes: RecordChange[]) {
  const ownerIds = changes
    .filter((c) => c.field === "ownerId")
    .flatMap((c) => [c.from, c.to])
    .filter((v): v is string => typeof v === "string");
  const staff = ownerIds.length
    ? await db.select().from(staffUsers).where(inArray(staffUsers.id, ownerIds))
    : [];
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
        return DELIVERABLE_TYPE_LABELS[value as DeliverableType];
      case "status":
        return DELIVERABLE_STATUS_LABELS[value as ClientStatus];
      case "waitingOn":
        return WAITING_ON_LABELS[value as WaitingOn];
      case "ownerId":
        return staff.find((s) => s.id === value)?.name ?? "unknown";
      case "dueDate":
      case "waitingSince":
        return formatDate(String(value));
      case "name":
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
export async function lockDeliverable(db: Db, id: string) {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, parseId(id)), isClientWork))
    .for("update");
  if (!task) throw new AppError(404, "Deliverable not found");
  const events = await currentVersionEvents(db, [task.id]);
  return asDeliverable(task, events.get(task.id));
}

export async function updateDeliverable(db: Db, actor: StaffDto, id: string, input: unknown) {
  const values = parse(deliverableUpdate, input);
  const today = todayAt(new Date());
  checkSince(values.waitingSince, today);
  return db.transaction(async (tx) => {
    const current = await lockDeliverable(tx, id);
    if (current.archivedAt) throw new AppError(409, "Restore this deliverable before editing it");
    await checkHandEdit(tx, current, values);
    if (values.type && values.type !== current.type) {
      const events = (await currentVersionEvents(tx, [current.id])).get(current.id);
      if (events?.some((kind) => kind !== "submitted")) {
        // Otherwise an approval given without the cover checks could become a cover.
        throw new AppError(409, "The type cannot change once this version has a decision");
      }
    }

    if (values.planId && values.planId !== current.planId) {
      await checkPlan(tx, current.projectId, values.planId);
    }
    const type = values.type ?? current.type;
    if (values.revisionPath && values.revisionPath !== current.revisionPath) {
      if (type !== "editorial_review") {
        throw new AppError(400, "Only an editorial review has a revision path");
      }
      if (!(await hasReachedClient(tx, current))) {
        throw new AppError(400, "The client chooses a path after receiving the editorial review");
      }
    }
    if (type !== "editorial_review" && current.revisionPath) values.revisionPath = null;

    // The stage is what is stored, so the record says what the stage says.
    const stage = await stageAfterEdit(tx, current, values);
    if (stage) {
      const events = (await currentVersionEvents(tx, [current.id])).get(current.id);
      values.status = clientStatus(stage, events);
      values.waitingOn = whoseMove(stage);
    } else {
      delete values.status;
      delete values.waitingOn;
    }
    const waitingOn = values.waitingOn ?? current.waitingOn;
    if (waitingOn === "nobody") values.waitingSince = null;
    else if (waitingOn !== current.waitingOn) values.waitingSince ??= today;
    if (values.ownerId === null) values.ownerId = await defaultOwner(tx, current.projectId, actor);

    const fields = Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[];
    const changes = diff("deliverable", current.id, current, values, fields);
    if (changes.length === 0) return getDeliverable(tx, current.id);
    if (values.type !== undefined || values.name !== undefined) {
      checkName(values.type ?? current.type, values.name !== undefined ? values.name : current.name);
    }
    if (values.ownerId && values.ownerId !== current.ownerId) {
      await requireActiveStaff(tx, values.ownerId);
    }

    const name = values.name !== undefined ? values.name : current.name;
    await tx
      .update(tasks)
      .set({
        title: titleFor(type, name),
        description: values.internalNextStep,
        assigneeId: values.ownerId ?? undefined,
        dueDate: values.dueDate,
        clientType: type,
        clientNextStep: values.clientNextStep,
        planId: values.planId,
        revisionPath: values.revisionPath,
        waitingSince: values.waitingSince,
        ...(stage && {
          stage,
          resumeStage: resumeStageAfter(current.stage, stage, current.resumeStage),
        }),
      })
      .where(eq(tasks.id, current.id));
    await recordChange(
      tx,
      actor,
      current.projectId,
      `${deliverableTitle(current)}: ${await describeChanges(tx, changes)}`,
      changes,
    );
    if (values.ownerId !== current.ownerId) {
      await bringOnto(tx, actor, current.projectId, values.ownerId);
    }
    return getDeliverable(tx, current.id);
  });
}

/** Takes a deliverable added by mistake out of use, or brings it back. */
export async function setDeliverableArchived(db: Db, actor: StaffDto, id: string, input: unknown) {
  const { archived } = parse(deliverableArchive, input);
  return db.transaction(async (tx) => {
    const current = await lockDeliverable(tx, id);
    if ((current.archivedAt !== null) === archived) return getDeliverable(tx, current.id);

    const stage: TaskStage = archived ? "cancelled" : (current.resumeStage ?? "in_progress");
    await tx
      .update(tasks)
      .set({ stage, resumeStage: resumeStageAfter(current.stage, stage, current.resumeStage) })
      .where(eq(tasks.id, current.id));
    await recordChange(
      tx,
      actor,
      current.projectId,
      `${deliverableTitle(current)} ${archived ? "archived" : "restored"}`,
    );
    return getDeliverable(tx, current.id);
  });
}
