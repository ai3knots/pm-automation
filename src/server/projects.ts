import { and, asc, eq, exists, inArray, isNull, ne, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import { clients, deliverables, projects, type RecordChange, staffUsers } from "../db/schema";
import {
  type ProjectDto,
  REVISION_POLICY_LABELS,
  STAGE_LABELS,
  STATE_LABELS,
  type StaffDto,
} from "../lib/domain";
import { checkRole } from "./assignees";
import { AppError } from "./errors";
import { revisionRule } from "./revisions";
import { diff, recordChange } from "./timeline";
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
  const { createdAt, updatedAt, ...project } = row.project;
  void createdAt;
  return {
    ...project,
    clientName: row.clientName,
    pmName: row.pmName,
    amName: row.amName,
    updatedAt: updatedAt.toISOString(),
  };
}

/** Mine: I am the PM or AM, or the follow-up owner of one of its open deliverables. */
function isMine(db: Db, staffId: string) {
  return or(
    eq(projects.pmId, staffId),
    eq(projects.amId, staffId),
    exists(
      db
        .select({ id: deliverables.id })
        .from(deliverables)
        .where(
          and(
            eq(deliverables.projectId, projects.id),
            eq(deliverables.ownerId, staffId),
            ne(deliverables.status, "approved"),
            isNull(deliverables.archivedAt),
          ),
        ),
    ),
  );
}

export async function listProjects(db: Db, filter: { clientId?: string; mineFor?: string } = {}) {
  const conditions: (SQL | undefined)[] = [];
  if (filter.clientId) conditions.push(eq(projects.clientId, parseId(filter.clientId)));
  if (filter.mineFor) conditions.push(isMine(db, filter.mineFor));
  const rows = await selectProjects(db)
    .where(and(...conditions))
    .orderBy(asc(projects.bookTitle));
  return rows.map(toDto);
}

export async function getProject(db: Db, id: string) {
  const [row] = await selectProjects(db).where(eq(projects.id, parseId(id)));
  if (!row) throw new AppError(404, "Project not found");
  return toDto(row);
}

export async function createProject(db: Db, actor: StaffDto, input: unknown) {
  const values = parse(projectCreate, input);
  return db.transaction(async (tx) => {
    const [client] = await tx.select().from(clients).where(eq(clients.id, values.clientId));
    if (!client) throw new AppError(400, "Client not found");
    await checkRole(tx, values.pmId, "pm");
    await checkRole(tx, values.amId, "am");

    const [project] = await tx
      .insert(projects)
      .values({ ...values, ...revisionRule({ revisionPolicy: null, revisionRounds: null }, values) })
      .returning();
    await recordChange(tx, actor, project.id, "Project created");
    return getProject(tx, project.id);
  });
}

const FIELD_LABELS = {
  bookTitle: "Book title",
  genre: "Genre",
  package: "Package",
  revisionPolicy: "Revision rule",
  revisionRounds: "Revision rounds",
  platforms: "Platforms",
  inclusions: "Also included",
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
    ...REVISION_POLICY_LABELS,
    ...Object.fromEntries(staff.map((s) => [s.id, s.name])),
  };
  const show = (field: string, value: RecordChange["from"]) => {
    if (value === null) return "none";
    if (["stage", "state", "revisionPolicy", "pmId", "amId"].includes(field)) return names[value];
    return typeof value === "number" ? String(value) : `"${value}"`;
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

    const next = { ...values, ...revisionRule(current, values) };
    const fields = Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[];
    const changes = diff("project", current.id, current, next, fields);
    if (changes.length === 0) return getProject(tx, current.id);

    if (values.pmId !== current.pmId) await checkRole(tx, values.pmId, "pm");
    if (values.amId !== current.amId) await checkRole(tx, values.amId, "am");

    await tx.update(projects).set(next).where(eq(projects.id, current.id));
    await recordChange(tx, actor, current.id, await describe(tx, changes), changes);
    return getProject(tx, current.id);
  });
}
