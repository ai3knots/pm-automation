import { asc, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { deliverables, projects, type RecordChange } from "../db/schema";
import { dateIn, formatDate } from "../lib/dates";
import {
  type DeliverableDto,
  DELIVERABLE_STATUS_LABELS,
  DELIVERABLE_TYPE_LABELS,
  type StaffDto,
  WAITING_ON_LABELS,
} from "../lib/domain";
import { AppError } from "./errors";
import { businessTimeZone } from "./time-zone";
import { diff, recordChange } from "./timeline";
import { deliverableCreate, deliverableUpdate, parse, parseId } from "./validation";

type Row = typeof deliverables.$inferSelect;

/** Overdue means the due date has passed and the deliverable is not approved. */
export function isOverdue(row: Pick<Row, "dueDate" | "status">, today: string) {
  return row.status !== "approved" && row.dueDate !== null && row.dueDate < today;
}

function toDto(row: Row, now: Date): DeliverableDto {
  const { id, projectId, type, version, status, waitingOn, dueDate, nextStep } = row;
  const overdue = isOverdue(row, dateIn(businessTimeZone(), now));
  return { id, projectId, type, version, status, waitingOn, dueDate, nextStep, overdue };
}

const name = (row: Pick<Row, "type" | "version">) =>
  `${DELIVERABLE_TYPE_LABELS[row.type]} v${row.version}`;

export async function listDeliverables(db: Db, projectId: string, now = new Date()) {
  const rows = await db
    .select()
    .from(deliverables)
    .where(eq(deliverables.projectId, parseId(projectId)))
    .orderBy(asc(deliverables.type), asc(deliverables.version), asc(deliverables.createdAt));
  return rows.map((row) => toDto(row, now));
}

export async function createDeliverable(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(deliverableCreate, input);
  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, parseId(projectId)));
    if (!project) throw new AppError(404, "Project not found");

    const [row] = await tx
      .insert(deliverables)
      .values({ ...values, projectId: project.id })
      .returning();
    const due = row.dueDate ? formatDate(row.dueDate) : "not confirmed";
    await recordChange(
      tx,
      actor,
      project.id,
      `${name(row)} added: ${DELIVERABLE_STATUS_LABELS[row.status]}, waiting on ${WAITING_ON_LABELS[row.waitingOn]}, due ${due}`,
    );
    return toDto(row, new Date());
  });
}

const FIELDS = ["type", "version", "status", "waitingOn", "dueDate", "nextStep"] as const;

const FIELD_LABELS: Record<(typeof FIELDS)[number], string> = {
  type: "Type",
  version: "Version",
  status: "Status",
  waitingOn: "Waiting on",
  dueDate: "Due date",
  nextStep: "Next step",
};

function show(change: RecordChange) {
  const format = (value: RecordChange["from"]) => {
    if (value === null) return "none";
    switch (change.field) {
      case "type":
        return DELIVERABLE_TYPE_LABELS[value as Row["type"]];
      case "status":
        return DELIVERABLE_STATUS_LABELS[value as Row["status"]];
      case "waitingOn":
        return WAITING_ON_LABELS[value as Row["waitingOn"]];
      case "dueDate":
        return formatDate(String(value));
      case "nextStep":
        return `"${value}"`;
      default:
        return String(value);
    }
  };
  const label = FIELD_LABELS[change.field as (typeof FIELDS)[number]];
  return `${label} changed from ${format(change.from)} to ${format(change.to)}`;
}

export async function updateDeliverable(db: Db, actor: StaffDto, id: string, input: unknown) {
  const values = parse(deliverableUpdate, input);
  return db.transaction(async (tx) => {
    // Locked, so two people saving at once cannot record the wrong earlier value.
    const [current] = await tx
      .select()
      .from(deliverables)
      .where(eq(deliverables.id, parseId(id)))
      .for("update");
    if (!current) throw new AppError(404, "Deliverable not found");

    const changes = diff("deliverable", current.id, current, values, FIELDS);
    if (changes.length === 0) return toDto(current, new Date());

    const [row] = await tx
      .update(deliverables)
      .set(values)
      .where(eq(deliverables.id, current.id))
      .returning();
    await recordChange(
      tx,
      actor,
      row.projectId,
      `${name(current)}: ${changes.map(show).join("; ")}`,
      changes,
    );
    return toDto(row, new Date());
  });
}
