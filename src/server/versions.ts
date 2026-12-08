// The version history of a deliverable. Staff only.
import { asc, desc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { deliverableVersions, staffUsers, tasks, versionEvents } from "../db/schema";
import { dateIn } from "../lib/dates";
import { deliverableTitle, type StaffDto, type VersionDto } from "../lib/domain";
import { type DeliverableRow, describeChanges, getDeliverable, lockDeliverable } from "./deliverables";
import { AppError } from "./errors";
import { businessTimeZone } from "./time-zone";
import { diff, recordChange } from "./timeline";
import { parse, parseId, versionCreate, versionUpdate } from "./validation";

/** Newest first. */
export async function listVersions(db: Db, deliverableId: string): Promise<VersionDto[]> {
  const deliverable = await getDeliverable(db, deliverableId);
  const rows = await db
    .select({ version: deliverableVersions, createdByName: staffUsers.name })
    .from(deliverableVersions)
    .leftJoin(staffUsers, eq(deliverableVersions.createdById, staffUsers.id))
    .where(eq(deliverableVersions.deliverableId, deliverable.id))
    .orderBy(desc(deliverableVersions.number));
  const events = await db
    .select({ event: versionEvents, actorName: staffUsers.name })
    .from(versionEvents)
    .innerJoin(staffUsers, eq(versionEvents.actorId, staffUsers.id))
    .where(
      inArray(
        versionEvents.versionId,
        rows.map((row) => row.version.id),
      ),
    )
    .orderBy(asc(versionEvents.sequence));

  return rows.map(({ version: v, createdByName }) => {
    const own = events.filter(({ event }) => event.versionId === v.id);
    return {
      id: v.id,
      number: v.number,
      note: v.note,
      fileUrl: v.fileUrl,
      createdByName,
      createdAt: v.createdAt.toISOString(),
      current: v.number === deliverable.version,
      events: own.map(({ event: e, actorName }) => ({
        id: e.id,
        kind: e.kind,
        actorName,
        createdAt: e.createdAt.toISOString(),
        comment: e.comment,
        checks: e.checks,
        overrideReason: e.overrideReason,
        channel: e.channel,
        saidAt: e.saidAt?.toISOString() ?? null,
        ownWork: e.kind === "approved" && e.actorId === v.createdById,
      })),
      fixed: own.some(({ event }) => event.kind !== "submitted"),
    };
  });
}

/**
 * Starts the next version: back in progress with the team. The old due date and
 * client next step described the old version, so they are replaced.
 */
export async function createVersion(db: Db, actor: StaffDto, deliverableId: string, input: unknown) {
  const values = parse(versionCreate, input);
  return db.transaction(async (tx) => {
    const current = await lockDeliverable(tx, deliverableId);
    if (current.archivedAt) throw new AppError(409, "Restore this deliverable before changing it");

    const number = current.version + 1;
    await tx.insert(deliverableVersions).values({
      deliverableId: current.id,
      number,
      note: values.note,
      fileUrl: values.fileUrl,
      createdById: actor.id,
    });
    const next = {
      version: number,
      waitingSince: dateIn(businessTimeZone(), new Date()),
      dueDate: values.dueDate ?? null,
      clientNextStep: values.clientNextStep ?? null,
    };
    const after: Partial<DeliverableRow> = {
      ...next,
      status: "in_progress",
      waitingOn: "team",
      // The internal note is the task's description, so it stays unless a new one is given.
      ...(values.internalNextStep && { internalNextStep: values.internalNextStep }),
    };
    const fields = Object.keys(after) as (keyof DeliverableRow)[];
    const changes = diff<DeliverableRow>("deliverable", current.id, current, after, fields);
    await tx
      .update(tasks)
      .set({
        ...next,
        description: after.internalNextStep,
        stage: "in_progress",
        resumeStage: null,
      })
      .where(eq(tasks.id, current.id));
    await recordChange(
      tx,
      actor,
      current.projectId,
      `${deliverableTitle({ ...current, version: number })} started: ${await describeChanges(tx, changes)}`,
      changes,
    );
    return getDeliverable(tx, current.id);
  });
}

export async function updateVersion(db: Db, actor: StaffDto, versionId: string, input: unknown) {
  const values = parse(versionUpdate, input);
  return db.transaction(async (tx) => {
    const [version] = await tx
      .select()
      .from(deliverableVersions)
      .where(eq(deliverableVersions.id, parseId(versionId)))
      .for("update");
    if (!version) throw new AppError(404, "Version not found");
    const deliverable = await lockDeliverable(tx, version.deliverableId);
    if (deliverable.archivedAt) {
      throw new AppError(409, "Restore this deliverable before changing it");
    }
    const events = await tx
      .select({ kind: versionEvents.kind })
      .from(versionEvents)
      .where(eq(versionEvents.versionId, version.id));
    if (events.some((e) => e.kind !== "submitted")) {
      throw new AppError(409, "This version has a decision, so it no longer changes");
    }

    const changed = [
      values.note !== undefined && values.note !== version.note && "note",
      values.fileUrl !== undefined && values.fileUrl !== version.fileUrl && "file link",
    ].filter(Boolean);
    if (changed.length === 0) return;

    await tx.update(deliverableVersions).set(values).where(eq(deliverableVersions.id, version.id));
    // Which fields changed, not their contents: a share link must stay removable.
    await recordChange(
      tx,
      actor,
      deliverable.projectId,
      `${deliverableTitle({ ...deliverable, version: version.number })}: ${changed.join(" and ")} updated`,
    );
  });
}
