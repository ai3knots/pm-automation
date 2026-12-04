import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  clients,
  deliverables,
  deliverableVersions,
  projectPlans,
  projects,
  type RecordChange,
  staffUsers,
} from "../db/schema";
import { dateIn, formatDate } from "../lib/dates";
import {
  type DeliverableDto,
  DELIVERABLE_STATUS_LABELS,
  DELIVERABLE_TYPE_LABELS,
  deliverableTitle,
  HAND_SET_STATUSES,
  REVISION_PATH_LABELS,
  type StaffDeliverableDto,
  type StaffDto,
  WAITING_ON_LABELS,
} from "../lib/domain";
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

type Row = typeof deliverables.$inferSelect;

const owner = alias(staffUsers, "owner");
const pm = alias(staffUsers, "pm");

function selectDeliverables(db: Db) {
  return db
    .select({
      deliverable: deliverables,
      clientName: clients.name,
      ownerName: owner.name,
      pmName: pm.name,
    })
    .from(deliverables)
    .innerJoin(projects, eq(deliverables.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(owner, eq(deliverables.ownerId, owner.id))
    .leftJoin(pm, eq(projects.pmId, pm.id))
    .$dynamic();
}

function toDto(
  { deliverable: d, ...names }: Awaited<ReturnType<typeof selectDeliverables>>[number],
  today: string,
  events: Awaited<ReturnType<typeof currentVersionEvents>>,
  rounds: Awaited<ReturnType<typeof roundSummaries>>,
): StaffDeliverableDto {
  // Who has the next move: the client, or on the team side the follow-up owner, else the PM.
  const ownerName = {
    client: names.clientName,
    team: names.ownerName ?? names.pmName,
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
        inArray(deliverables.projectId, ids),
        includeArchived ? undefined : isNull(deliverables.archivedAt),
      ),
    )
    .orderBy(asc(deliverables.type), asc(deliverables.version), asc(deliverables.createdAt));
  const today = todayAt(now);
  const found = rows.map((row) => row.deliverable.id);
  const events = await currentVersionEvents(db, found);
  const rounds = await roundSummaries(db, found);
  return rows.map((row) => toDto(row, today, events, rounds));
}

export async function getDeliverable(db: Db, id: string) {
  const [row] = await selectDeliverables(db).where(eq(deliverables.id, parseId(id)));
  if (!row) throw new AppError(404, "Deliverable not found");
  const events = await currentVersionEvents(db, [row.deliverable.id]);
  const rounds = await roundSummaries(db, [row.deliverable.id]);
  return toDto(row, todayAt(new Date()), events, rounds);
}

/** A deliverable can only be covered by a purchase that stands, on its own project. */
async function checkPlan(db: Db, projectId: string, planId: string) {
  const [plan] = await db.select().from(projectPlans).where(eq(projectPlans.id, planId));
  if (plan?.projectId !== projectId || plan.status === "cancelled") {
    throw new AppError(400, "That is not a current purchase on this project");
  }
}

const FOLLOWS_CLIENT =
  "This follows the client's decision: record it on the deliverable's page, or start a new version";

/**
 * Review and the client's decisions move a deliverable, not typing. Once it is
 * with the client, its status and who has the next move cannot be edited.
 */
async function checkHandEdit(
  db: Db,
  current: Row,
  values: Partial<Pick<Row, "status" | "waitingOn">>,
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

/** Unapproved deliverables someone is waiting on, most urgent first. */
export function blockers<T extends StaffDeliverableDto>(list: T[]) {
  return list
    .filter((d) => !d.archived && d.status !== "approved" && d.waitingOn !== "nobody")
    .sort(compareUrgency);
}

function checkName(type: Row["type"], name: string | null | undefined) {
  if (type === "other" && !name) throw new AppError(400, "Give this deliverable a name");
}

function checkSince(waitingSince: string | null | undefined, today: string) {
  if (waitingSince && waitingSince > today) {
    throw new AppError(400, "Waiting since cannot be in the future");
  }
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

    const [row] = await tx
      .insert(deliverables)
      .values({
        ...values,
        projectId: project.id,
        waitingSince: values.waitingOn === "nobody" ? null : (values.waitingSince ?? today),
      })
      .returning();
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
    await bringOnto(tx, actor, project.id, row.ownerId);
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
        return REVISION_PATH_LABELS[value as NonNullable<Row["revisionPath"]>];
      case "type":
        return DELIVERABLE_TYPE_LABELS[value as Row["type"]];
      case "status":
        return DELIVERABLE_STATUS_LABELS[value as Row["status"]];
      case "waitingOn":
        return WAITING_ON_LABELS[value as Row["waitingOn"]];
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
  const [row] = await db
    .select()
    .from(deliverables)
    .where(eq(deliverables.id, parseId(id)))
    .for("update");
  if (!row) throw new AppError(404, "Deliverable not found");
  return row;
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

    const waitingOn = values.waitingOn ?? current.waitingOn;
    if (waitingOn === "nobody") values.waitingSince = null;
    else if (waitingOn !== current.waitingOn) values.waitingSince ??= today;

    const fields = Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[];
    const changes = diff("deliverable", current.id, current, values, fields);
    if (changes.length === 0) return getDeliverable(tx, current.id);
    if (values.type !== undefined || values.name !== undefined) {
      checkName(values.type ?? current.type, values.name !== undefined ? values.name : current.name);
    }
    if (values.ownerId && values.ownerId !== current.ownerId) {
      await requireActiveStaff(tx, values.ownerId);
    }

    await tx.update(deliverables).set(values).where(eq(deliverables.id, current.id));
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

    await tx
      .update(deliverables)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(deliverables.id, current.id));
    await recordChange(
      tx,
      actor,
      current.projectId,
      `${deliverableTitle(current)} ${archived ? "archived" : "restored"}`,
    );
    return getDeliverable(tx, current.id);
  });
}
