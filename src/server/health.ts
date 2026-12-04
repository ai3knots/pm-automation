// Client relationship health: concerns, ratings and who should not be sold to.
// Staff only, never part of project status.
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import { concerns, healthEvents, projects, type RecordChange, staffUsers } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import {
  CHECKPOINT_LABELS,
  type ConcernAlert,
  type ConcernDto,
  effectiveRating,
  HEALTH_LABELS,
  type HealthDto,
  type HealthEventDto,
  type PitchBlock,
  type ProjectHealthSummary,
  SEVERITY_LABELS,
} from "../lib/health";
import { managesAccounts } from "../lib/roles";
import { requireActiveStaff } from "./assignees";
import { AppError } from "./errors";
import { diff, recordChange, requireProject } from "./timeline";
import { concernCreate, concernUpdate, healthRecord, parse, parseId } from "./validation";

/** Concerns are only seen by account management and admins, so only they can own one. */
async function requireConcernOwner(db: Db, staffId: string) {
  const staff = await requireActiveStaff(db, staffId);
  if (!managesAccounts(staff.role)) {
    throw new AppError(400, "A concern can only be given to account management or an admin");
  }
}

const raiser = alias(staffUsers, "raiser");
const owner = alias(staffUsers, "concern_owner");
const resolver = alias(staffUsers, "resolver");

async function listConcerns(db: Db, projectId: string): Promise<ConcernDto[]> {
  const rows = await db
    .select({
      concern: concerns,
      raisedBy: raiser.name,
      ownerName: owner.name,
      resolvedBy: resolver.name,
    })
    .from(concerns)
    .leftJoin(raiser, eq(concerns.raisedById, raiser.id))
    .leftJoin(owner, eq(concerns.ownerId, owner.id))
    .leftJoin(resolver, eq(concerns.resolvedById, resolver.id))
    .where(eq(concerns.projectId, projectId))
    .orderBy(desc(concerns.createdAt));
  return rows
    .map(({ concern: c, raisedBy, ownerName, resolvedBy }) => ({
      id: c.id,
      projectId: c.projectId,
      summary: c.summary,
      severity: c.severity,
      status: c.status,
      source: c.source,
      raisedBy: raisedBy ?? "Voice agent",
      ownerId: c.ownerId,
      ownerName,
      createdAt: c.createdAt.toISOString(),
      resolution: c.resolution,
      resolvedBy,
      resolvedAt: c.resolvedAt?.toISOString() ?? null,
    }))
    .sort(
      // Open before resolved, then major before minor; otherwise newest first.
      (a, b) =>
        Number(a.status !== "open") - Number(b.status !== "open") ||
        Number(a.severity !== "major") - Number(b.severity !== "major"),
    );
}

async function listHealthEvents(db: Db, projectId: string): Promise<HealthEventDto[]> {
  const rows = await db
    .select({ event: healthEvents, recordedBy: staffUsers.name })
    .from(healthEvents)
    .innerJoin(staffUsers, eq(healthEvents.recordedById, staffUsers.id))
    .where(eq(healthEvents.projectId, projectId))
    .orderBy(desc(healthEvents.sequence));
  return rows.map(({ event, recordedBy }) => ({
    id: event.id,
    rating: event.rating,
    reason: event.reason,
    checkpoint: event.checkpoint,
    recordedBy,
    createdAt: event.createdAt.toISOString(),
  }));
}

/** The rating that applies to each project, and how many concerns are open on it. */
export async function healthSummaries(
  db: Db,
  projectIds: string[],
): Promise<Map<string, ProjectHealthSummary>> {
  if (projectIds.length === 0) return new Map();
  const open = await db
    .select({ projectId: concerns.projectId, severity: concerns.severity })
    .from(concerns)
    .where(and(inArray(concerns.projectId, projectIds), eq(concerns.status, "open")));
  const ratings = await db
    .select({ projectId: healthEvents.projectId, rating: healthEvents.rating })
    .from(healthEvents)
    .where(inArray(healthEvents.projectId, projectIds))
    .orderBy(asc(healthEvents.sequence));
  // Later ones replace earlier ones.
  const latest = new Map(ratings.map((r) => [r.projectId, r.rating]));
  return new Map(
    projectIds.map((id) => {
      const own = open.filter((c) => c.projectId === id);
      return [id, { rating: effectiveRating(latest.get(id) ?? null, own), openConcerns: own.length }];
    }),
  );
}

/**
 * Every reason not to offer this client extra services: an open major concern, or
 * a Red rating, on any of their books. Resolve the relationship first.
 */
export async function pitchBlocks(db: Db, clientId: string): Promise<PitchBlock[]> {
  const books = await db
    .select({ id: projects.id, bookTitle: projects.bookTitle })
    .from(projects)
    .where(eq(projects.clientId, parseId(clientId)))
    .orderBy(asc(projects.bookTitle));
  const ids = books.map((b) => b.id);
  if (ids.length === 0) return [];
  const major = await db
    .select({ projectId: concerns.projectId })
    .from(concerns)
    .where(
      and(
        inArray(concerns.projectId, ids),
        eq(concerns.status, "open"),
        eq(concerns.severity, "major"),
      ),
    );
  const summaries = await healthSummaries(db, ids);
  const blocks: PitchBlock[] = [];
  for (const { id, bookTitle } of books) {
    const reason = major.some((c) => c.projectId === id)
      ? "major_concern"
      : summaries.get(id)?.rating === "red"
        ? "red_rating"
        : null;
    if (reason) blocks.push({ projectId: id, bookTitle, reason });
  }
  return blocks;
}

export async function getProjectHealth(db: Db, projectId: string): Promise<HealthDto> {
  const id = await requireProject(db, projectId);
  const [{ clientId }] = await db
    .select({ clientId: projects.clientId })
    .from(projects)
    .where(eq(projects.id, id));
  const list = await listConcerns(db, id);
  const history = await listHealthEvents(db, id);
  const recorded = history[0] ?? null;
  return {
    rating: effectiveRating(
      recorded?.rating ?? null,
      list.filter((c) => c.status === "open"),
    ),
    recorded,
    concerns: list,
    history,
    pitchBlocks: await pitchBlocks(db, clientId),
  };
}

/** Open major concerns on this person's books, or given to them to deal with. Oldest first. */
export async function listConcernAlerts(db: Db, staff: StaffDto): Promise<ConcernAlert[]> {
  return db
    .select({
      id: concerns.id,
      projectId: concerns.projectId,
      bookTitle: projects.bookTitle,
      summary: concerns.summary,
      ownerName: owner.name,
    })
    .from(concerns)
    .innerJoin(projects, eq(concerns.projectId, projects.id))
    .leftJoin(owner, eq(concerns.ownerId, owner.id))
    .where(
      and(
        eq(concerns.status, "open"),
        eq(concerns.severity, "major"),
        or(
          eq(projects.pmId, staff.id),
          eq(projects.amId, staff.id),
          eq(concerns.ownerId, staff.id),
        ),
      ),
    )
    .orderBy(asc(concerns.createdAt));
}

export async function raiseConcern(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(concernCreate, input);
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    let ownerId = values.ownerId;
    if (ownerId) await requireConcernOwner(tx, ownerId);
    if (ownerId === undefined) {
      const [pm] = await tx
        .select({ id: staffUsers.id })
        .from(projects)
        .innerJoin(staffUsers, eq(projects.pmId, staffUsers.id))
        .where(and(eq(projects.id, id), eq(staffUsers.isActive, true)));
      ownerId = pm?.id ?? null;
    }
    await tx.insert(concerns).values({
      projectId: id,
      summary: values.summary,
      severity: values.severity,
      ownerId,
      raisedById: actor.id,
    });
    await recordChange(
      tx,
      actor,
      id,
      `${SEVERITY_LABELS[values.severity]} concern raised: "${values.summary}"`,
    );
    return getProjectHealth(tx, id);
  });
}

const FIELD_LABELS = {
  summary: "Wording",
  severity: "Seriousness",
  ownerId: "Owner",
} as const;

export async function updateConcern(db: Db, actor: StaffDto, concernId: string, input: unknown) {
  const { status, resolution, ...values } = parse(concernUpdate, input);
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(concerns)
      .where(eq(concerns.id, parseId(concernId)))
      .for("update");
    if (!current) throw new AppError(404, "Concern not found");
    const reopening = status === "open" && current.status === "resolved";
    if (current.status === "resolved" && !reopening) {
      throw new AppError(409, "This concern is resolved. Reopen it first");
    }
    const resolving = status === "resolved";
    if (resolving && !resolution) throw new AppError(400, "Say how it was resolved");
    if (resolution && !resolving) throw new AppError(400, "A resolution goes with resolving it");

    const fields = Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[];
    const changes: RecordChange[] = diff("concern", current.id, current, values, fields);
    if (values.ownerId && values.ownerId !== current.ownerId) {
      await requireConcernOwner(tx, values.ownerId);
    }
    if (resolving || reopening) {
      changes.push({
        entity: "concern",
        entityId: current.id,
        field: "status",
        from: current.status,
        to: status,
      });
    }
    if (changes.length === 0) return getProjectHealth(tx, current.projectId);

    await tx
      .update(concerns)
      .set({
        ...values,
        ...(resolving
          ? { status: "resolved", resolution, resolvedById: actor.id, resolvedAt: new Date() }
          : {}),
        ...(reopening
          ? { status: "open", resolution: null, resolvedById: null, resolvedAt: null }
          : {}),
      })
      .where(eq(concerns.id, current.id));

    const staff = await tx.select().from(staffUsers);
    const show = (field: string, value: RecordChange["from"]) => {
      if (value === null) return "none";
      if (field === "ownerId") return staff.find((s) => s.id === value)?.name ?? "unknown";
      if (field === "severity") return SEVERITY_LABELS[value as ConcernDto["severity"]];
      return `"${value}"`;
    };
    const edits = changes
      .filter((c) => c.field !== "status")
      .map((c) => {
        const label = FIELD_LABELS[c.field as keyof typeof FIELD_LABELS];
        return `${label} changed from ${show(c.field, c.from)} to ${show(c.field, c.to)}`;
      });
    const told = [
      resolving ? `resolved: ${resolution}` : null,
      reopening ? "reopened" : null,
      ...edits,
    ].filter(Boolean);
    await recordChange(
      tx,
      actor,
      current.projectId,
      `Concern "${values.summary ?? current.summary}": ${told.join("; ")}`,
      changes,
    );
    return getProjectHealth(tx, current.projectId);
  });
}

export async function recordHealth(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(healthRecord, input);
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    await tx.insert(healthEvents).values({ ...values, projectId: id, recordedById: actor.id });
    const when = values.checkpoint
      ? ` (${CHECKPOINT_LABELS[values.checkpoint].toLowerCase()})`
      : "";
    await recordChange(
      tx,
      actor,
      id,
      `Health rated ${HEALTH_LABELS[values.rating]}${when}: ${values.reason}`,
    );
    return getProjectHealth(tx, id);
  });
}
