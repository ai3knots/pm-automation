import { and, asc, eq, exists, inArray, isNotNull, notInArray, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  clients,
  projectAccountManagers,
  projects,
  type RecordChange,
  staffUsers,
  tasks,
} from "../db/schema";
import { formatDate } from "../lib/dates";
import {
  PROJECT_COLOR_LABELS,
  PROJECT_ICON_LABELS,
  type ProjectDto,
  STAGE_LABELS,
  STATE_LABELS,
  type StaffDto,
} from "../lib/domain";
import { formatMoney } from "../lib/money";
import { type Actor, can } from "../lib/rbac";
import { ensureActor, visibleProjectsWhere } from "./access";
import { checkRole } from "./assignees";
import { AppError } from "./errors";
import { diff, recordChange } from "./timeline";
import { parse, parseId, projectCreate, projectUpdate } from "./validation";

const pm = alias(staffUsers, "pm");
const am = alias(staffUsers, "am");
const lead = alias(staffUsers, "lead");

function selectProjects(db: Db) {
  return db
    .select({
      project: projects,
      clientName: clients.name,
      pmName: pm.name,
      amName: am.name,
      createdByName: lead.name,
    })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(pm, eq(projects.pmId, pm.id))
    .leftJoin(am, eq(projects.amId, am.id))
    .leftJoin(lead, eq(projects.createdById, lead.id))
    .$dynamic();
}

/** The account managers beside the primary one, by project, in name order. */
async function additionalAmsOf(db: Db, projectIds: string[]) {
  const rows = projectIds.length
    ? await db
        .select({
          projectId: projectAccountManagers.projectId,
          id: staffUsers.id,
          name: staffUsers.name,
        })
        .from(projectAccountManagers)
        .innerJoin(staffUsers, eq(projectAccountManagers.staffId, staffUsers.id))
        .where(inArray(projectAccountManagers.projectId, projectIds))
        .orderBy(asc(staffUsers.name), asc(staffUsers.id))
    : [];
  const result = new Map<string, ProjectDto["additionalAms"]>();
  for (const { projectId, ...person } of rows) {
    result.set(projectId, [...(result.get(projectId) ?? []), person]);
  }
  return result;
}

async function toDtos(
  db: Db,
  rows: Awaited<ReturnType<typeof selectProjects>>,
  actor?: Actor,
): Promise<ProjectDto[]> {
  const additional = await additionalAmsOf(
    db,
    rows.map((row) => row.project.id),
  );
  const canSeeFinancials = actor ? can(actor, "projects.financials.read") : true;
  return rows.map(({ project: { createdAt, updatedAt, ...project }, ...names }) => {
    void createdAt;
    return {
      ...project,
      budgetCents: canSeeFinancials ? project.budgetCents : null,
      ...names,
      additionalAms: additional.get(project.id) ?? [],
      updatedAt: updatedAt.toISOString(),
    };
  });
}

/** Projects where this person is the PM or one of the account managers. */
export function onAccountTeam(db: Db, staffId: string) {
  return or(
    eq(projects.pmId, staffId),
    eq(projects.amId, staffId),
    exists(
      db
        .select({ id: projectAccountManagers.staffId })
        .from(projectAccountManagers)
        .where(
          and(
            eq(projectAccountManagers.projectId, projects.id),
            eq(projectAccountManagers.staffId, staffId),
          ),
        ),
    ),
  );
}

/** Client work that is neither approved nor dropped. */
const openClientWork = and(
  isNotNull(tasks.clientType),
  notInArray(tasks.stage, ["completed", "cancelled"]),
);

/** Mine: on its account team, or the owner of one of its open client-facing tasks. */
function isMine(db: Db, staffId: string) {
  return or(
    onAccountTeam(db, staffId),
    exists(
      db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.projectId, projects.id), eq(tasks.assigneeId, staffId), openClientWork)),
    ),
  );
}

export async function listProjects(
  db: Db,
  filter: { clientId?: string; mineFor?: string } = {},
  actorOrDto?: Actor | StaffDto,
) {
  const conditions: (SQL | undefined)[] = [];
  let actor: Actor | undefined;
  if (actorOrDto) {
    actor = await ensureActor(db, actorOrDto);
    const vis = await visibleProjectsWhere(db, actor, "projects.read");
    if (vis) conditions.push(vis);
  }
  if (filter.clientId) conditions.push(eq(projects.clientId, parseId(filter.clientId)));
  if (filter.mineFor) conditions.push(isMine(db, filter.mineFor));
  const rows = await selectProjects(db)
    .where(and(...conditions))
    .orderBy(asc(projects.bookTitle));
  return toDtos(db, rows, actor);
}

export async function getProject(db: Db, id: string, actorOrDto?: Actor | StaffDto) {
  const projectId = parseId(id);
  let actor: Actor | undefined;
  let vis: SQL | undefined;
  if (actorOrDto) {
    actor = await ensureActor(db, actorOrDto);
    vis = await visibleProjectsWhere(db, actor, "projects.read");
  }
  const rows = await selectProjects(db).where(
    vis ? and(eq(projects.id, projectId), vis) : eq(projects.id, projectId),
  );
  if (rows.length === 0) throw new AppError(404, "Project not found");
  return (await toDtos(db, rows, actor))[0];
}

/**
 * The additional account managers as they will be stored. The primary one is not
 * listed twice, and there are none without a primary.
 */
function settleAdditional(ids: string[], primaryId: string | null) {
  const others = [...new Set(ids)].filter((id) => id !== primaryId).sort();
  if (others.length > 0 && !primaryId) {
    throw new AppError(400, "A project with account managers needs a primary one");
  }
  return others;
}

function checkDates(startDate: string | null, endDate: string | null) {
  if (startDate && endDate && endDate < startDate) {
    throw new AppError(400, "The end date cannot be before the start date");
  }
}

export async function createProject(db: Db, actorOrDto: Actor | StaffDto, input: unknown) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.write")) {
    throw new AppError(403, "Your role does not have permission to create projects");
  }
  const values = parse(projectCreate, input);
  if (
    values.budgetCents !== undefined &&
    values.budgetCents !== null &&
    !can(actor, "projects.financials.read")
  ) {
    throw new AppError(403, "Your role does not have permission to set project financials");
  }
  if (
    (values.pmId || values.amId || (values.additionalAmIds && values.additionalAmIds.length > 0)) &&
    !can(actor, "projects.team.assign")
  ) {
    throw new AppError(403, "Your role does not have permission to assign project managers or account managers");
  }

  return db.transaction(async (tx) => {
    const [client] = await tx.select().from(clients).where(eq(clients.id, values.clientId));
    if (!client) throw new AppError(400, "Lead not found");
    if (client.status !== "closed") {
      throw new AppError(409, "Mark the lead closed (paid) before adding a project for them");
    }
    const { additionalAmIds = [], ...columns } = values;
    const others = settleAdditional(additionalAmIds, columns.amId ?? null);
    checkDates(columns.startDate ?? null, columns.endDate ?? null);
    await checkRole(tx, columns.pmId, "pm");
    for (const id of [columns.amId, ...others]) await checkRole(tx, id, "am");

    const [project] = await tx
      .insert(projects)
      .values({
        ...columns,
        createdById: actor.id,
      })
      .returning();
    if (others.length > 0) {
      await tx
        .insert(projectAccountManagers)
        .values(others.map((staffId) => ({ projectId: project.id, staffId })));
    }
    await recordChange(tx, actor, project.id, "Project created");
    return getProject(tx, project.id, actor);
  });
}

const FIELD_LABELS = {
  bookTitle: "Book title",
  genre: "Genre",
  package: "Package",
  platforms: "Platforms",
  inclusions: "Also included",
  pmId: "PM",
  amId: "AM",
  additionalAmIds: "Additional AMs",
  stage: "Stage",
  state: "State",
  icon: "Icon",
  color: "Icon colour",
  startDate: "Start date",
  endDate: "End date",
  clientTargetDate: "Client’s target date",
  clientTargetReason: "Reason for the target date",
  tags: "Tags",
  budgetCents: "Budget",
  estimatedHours: "Estimated hours",
} as const;

const VALUE_LABELS: Partial<Record<string, Record<string, string>>> = {
  stage: STAGE_LABELS,
  state: STATE_LABELS,
  icon: PROJECT_ICON_LABELS,
  color: PROJECT_COLOR_LABELS,
};

const PEOPLE_FIELDS = ["pmId", "amId", "additionalAmIds"];

async function describe(db: Db, changes: RecordChange[]) {
  const ids = changes
    .filter((c) => PEOPLE_FIELDS.includes(c.field))
    .flatMap((c) => [c.from, c.to])
    .flatMap((v) => (typeof v === "string" ? v.split(",") : []));
  const staff = ids.length
    ? await db.select().from(staffUsers).where(inArray(staffUsers.id, ids))
    : [];
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const show = (field: string, value: RecordChange["from"]) => {
    if (value === null) return "none";
    if (PEOPLE_FIELDS.includes(field)) {
      return String(value)
        .split(",")
        .map((id) => names.get(id))
        .join(", ");
    }
    const labels = VALUE_LABELS[field];
    if (labels) return labels[value];
    if (field === "budgetCents") return formatMoney(Number(value));
    if (["startDate", "endDate", "clientTargetDate"].includes(field)) return formatDate(String(value));
    return typeof value === "number" ? String(value) : `"${value}"`;
  };
  return changes
    .map((c) => {
      // The text itself is left out of the permanent record, so a mistake in it can be removed.
      if (c.field === "description") return "Description edited";
      const label = FIELD_LABELS[c.field as keyof typeof FIELD_LABELS];
      return `${label} changed from ${show(c.field, c.from)} to ${show(c.field, c.to)}`;
    })
    .join("; ");
}

/** Lists as single values, so that they compare and read like any other field. */
function flat<T extends { tags?: string[] }>(project: T, additionalAmIds: string[] | undefined) {
  return {
    ...project,
    tags: project.tags === undefined ? undefined : project.tags.join(", ") || null,
    additionalAmIds:
      additionalAmIds === undefined ? undefined : additionalAmIds.join(",") || null,
  };
}

export async function updateProject(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.write")) {
    throw new AppError(403, "Your role does not have permission to edit projects");
  }
  const projectId = parseId(id);
  const values = parse(projectUpdate, input);

  return db.transaction(async (tx) => {
    const vis = await visibleProjectsWhere(tx, actor, "projects.write");
    // Locked, so two people saving at once cannot record the wrong earlier value.
    const [current] = await tx
      .select()
      .from(projects)
      .where(vis ? and(eq(projects.id, projectId), vis) : eq(projects.id, projectId))
      .for("update");
    if (!current) throw new AppError(404, "Project not found");

    const { additionalAmIds, ...columns } = values;
    const next = { ...columns };
    const currentOthers = ((await additionalAmsOf(tx, [current.id])).get(current.id) ?? [])
      .map((person) => person.id)
      .sort();
    const nextOthers = settleAdditional(
      additionalAmIds ?? currentOthers,
      next.amId === undefined ? current.amId : next.amId,
    );
    checkDates(
      next.startDate === undefined ? current.startDate : next.startDate,
      next.endDate === undefined ? current.endDate : next.endDate,
    );

    const fields = Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[];
    const changes = diff<Record<keyof typeof FIELD_LABELS, unknown>>(
      "project",
      current.id,
      flat(current, currentOthers),
      flat(next, nextOthers),
      fields,
    );
    if (next.description !== undefined && next.description !== current.description) {
      changes.push({
        entity: "project",
        entityId: current.id,
        field: "description",
        from: null,
        to: null,
      });
    }
    if (changes.length === 0) return getProject(tx, current.id, actor);

    if (
      changes.some((c) => c.field === "budgetCents") &&
      !can(actor, "projects.financials.read")
    ) {
      throw new AppError(403, "Your role does not have permission to change project financials");
    }
    if (
      changes.some((c) => PEOPLE_FIELDS.includes(c.field)) &&
      !can(actor, "projects.team.assign")
    ) {
      throw new AppError(403, "Your role does not have permission to assign project managers or account managers");
    }

    // Only newly given work is checked, so someone who has left can stay on record.
    if (next.pmId !== current.pmId) await checkRole(tx, next.pmId, "pm");
    if (next.amId !== current.amId) await checkRole(tx, next.amId, "am");
    const added = nextOthers.filter((id) => !currentOthers.includes(id));
    for (const staffId of added) await checkRole(tx, staffId, "am");
    const removed = currentOthers.filter((id) => !nextOthers.includes(id));

    await tx
      .update(projects)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(projects.id, current.id));
    if (removed.length > 0) {
      await tx
        .delete(projectAccountManagers)
        .where(
          and(
            eq(projectAccountManagers.projectId, current.id),
            inArray(projectAccountManagers.staffId, removed),
          ),
        );
    }
    if (added.length > 0) {
      await tx
        .insert(projectAccountManagers)
        .values(added.map((staffId) => ({ projectId: current.id, staffId })));
    }
    // The PM follows up client work they own, so it passes to whoever takes over.
    if (current.pmId && next.pmId && next.pmId !== current.pmId) {
      await tx
        .update(tasks)
        .set({ assigneeId: next.pmId })
        .where(
          and(eq(tasks.projectId, current.id), eq(tasks.assigneeId, current.pmId), openClientWork),
        );
    }
    await recordChange(tx, actor, current.id, await describe(tx, changes), changes);
    return getProject(tx, current.id, actor);
  });
}
