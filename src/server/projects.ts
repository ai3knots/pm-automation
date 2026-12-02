import { asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import { clients, projects, type RecordChange, staffUsers, timelineEntries } from "../db/schema";
import { type ProjectDto, STAGE_LABELS, STATE_LABELS, type StaffDto } from "../lib/domain";
import { AppError } from "./errors";
import { parse, parseId, projectCreate, projectUpdate } from "./validation";

const pm = alias(staffUsers, "pm");
const am = alias(staffUsers, "am");

function selectProjects(db: Db) {
  return db
    .select({ project: projects, clientName: clients.name, pmName: pm.name, amName: am.name })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(pm, eq(projects.pmId, pm.id))
    .leftJoin(am, eq(projects.amId, am.id))
    .$dynamic();
}

function toDto(row: Awaited<ReturnType<typeof selectProjects>>[number]): ProjectDto {
  const { id, clientId, bookTitle, genre, pmId, amId, stage, state, updatedAt } = row.project;
  return {
    id,
    clientId,
    bookTitle,
    genre,
    package: row.project.package,
    pmId,
    amId,
    stage,
    state,
    clientName: row.clientName,
    pmName: row.pmName,
    amName: row.amName,
    updatedAt: updatedAt.toISOString(),
  };
}

export async function listProjects(db: Db, filter: { clientId?: string } = {}) {
  let query = selectProjects(db);
  if (filter.clientId) query = query.where(eq(projects.clientId, parseId(filter.clientId)));
  return (await query.orderBy(asc(projects.bookTitle))).map(toDto);
}

export async function getProject(db: Db, id: string) {
  const [row] = await selectProjects(db).where(eq(projects.id, parseId(id)));
  if (!row) throw new AppError(404, "Project not found");
  return toDto(row);
}

/** Checks that a newly assigned PM or AM is an active staff member who can hold that role. */
async function checkAssignee(db: Db, staffId: string | null | undefined, role: "pm" | "am") {
  if (!staffId) return;
  const [staff] = await db.select().from(staffUsers).where(eq(staffUsers.id, staffId));
  if (!staff?.isActive || (staff.role !== role && staff.role !== "admin")) {
    throw new AppError(400, `That person cannot be assigned as ${role.toUpperCase()}`);
  }
}

export async function createProject(db: Db, actor: StaffDto, input: unknown) {
  const values = parse(projectCreate, input);
  return db.transaction(async (tx) => {
    const [client] = await tx.select().from(clients).where(eq(clients.id, values.clientId));
    if (!client) throw new AppError(400, "Client not found");
    await checkAssignee(tx, values.pmId, "pm");
    await checkAssignee(tx, values.amId, "am");

    const [project] = await tx.insert(projects).values(values).returning();
    await tx.insert(timelineEntries).values({
      projectId: project.id,
      occurredAt: new Date(),
      recordedByType: "staff",
      recordedByStaffId: actor.id,
      kind: "record_change",
      summary: "Project created",
    });
    return getProject(tx, project.id);
  });
}

const FIELD_LABELS = {
  bookTitle: "Book title",
  genre: "Genre",
  package: "Package",
  pmId: "PM",
  amId: "AM",
  stage: "Stage",
  state: "State",
} as const;

async function describe(db: Db, changes: RecordChange[]) {
  const ids = changes
    .filter((c) => c.field === "pmId" || c.field === "amId")
    .flatMap((c) => [c.from, c.to])
    .filter((v): v is string => typeof v === "string");
  const staff = ids.length
    ? await db.select().from(staffUsers).where(inArray(staffUsers.id, ids))
    : [];
  const names: Record<string, string> = {
    ...STAGE_LABELS,
    ...STATE_LABELS,
    ...Object.fromEntries(staff.map((s) => [s.id, s.name])),
  };
  const show = (field: string, value: RecordChange["from"]) => {
    if (value === null) return "none";
    return ["stage", "state", "pmId", "amId"].includes(field) ? names[value] : `"${value}"`;
  };
  return changes
    .map((c) => {
      const label = FIELD_LABELS[c.field as keyof typeof FIELD_LABELS];
      return `${label} changed from ${show(c.field, c.from)} to ${show(c.field, c.to)}`;
    })
    .join("; ");
}

export async function updateProject(db: Db, actor: StaffDto, id: string, input: unknown) {
  const values = parse(projectUpdate, input);
  return db.transaction(async (tx) => {
    // Locked, so two people saving at once cannot record the wrong earlier value.
    const [current] = await tx
      .select()
      .from(projects)
      .where(eq(projects.id, parseId(id)))
      .for("update");
    if (!current) throw new AppError(404, "Project not found");

    const changes: RecordChange[] = (Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[])
      .filter((field) => values[field] !== undefined && values[field] !== current[field])
      .map((field) => ({
        entity: "project",
        entityId: current.id,
        field,
        from: current[field],
        to: values[field] ?? null,
      }));
    if (changes.length === 0) return getProject(tx, current.id);

    if (values.pmId !== current.pmId) await checkAssignee(tx, values.pmId, "pm");
    if (values.amId !== current.amId) await checkAssignee(tx, values.amId, "am");

    await tx.update(projects).set(values).where(eq(projects.id, current.id));
    await tx.insert(timelineEntries).values({
      projectId: current.id,
      occurredAt: new Date(),
      recordedByType: "staff",
      recordedByStaffId: actor.id,
      kind: "record_change",
      summary: await describe(tx, changes),
      changes,
    });
    return getProject(tx, current.id);
  });
}
