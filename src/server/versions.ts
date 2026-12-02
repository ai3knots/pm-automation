// The version history of a deliverable. Staff only.
import { desc, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { deliverables, deliverableVersions, staffUsers } from "../db/schema";
import { dateIn } from "../lib/dates";
import { deliverableTitle, type StaffDto, type VersionDto } from "../lib/domain";
import { describeChanges, getDeliverable, lockDeliverable } from "./deliverables";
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
  return rows.map(({ version: v, createdByName }) => ({
    id: v.id,
    number: v.number,
    note: v.note,
    fileUrl: v.fileUrl,
    createdByName,
    createdAt: v.createdAt.toISOString(),
    current: v.number === deliverable.version,
  }));
}

/**
 * Starts the next version: back in progress with the team. The old due date and
 * next steps described the old version, so they are replaced, not carried over.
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
      status: "in_progress" as const,
      waitingOn: "team" as const,
      waitingSince: dateIn(businessTimeZone(), new Date()),
      dueDate: values.dueDate ?? null,
      clientNextStep: values.clientNextStep ?? null,
      internalNextStep: values.internalNextStep ?? null,
    };
    const fields = Object.keys(next) as (keyof typeof next)[];
    const changes = diff("deliverable", current.id, current, next, fields);
    await tx.update(deliverables).set(next).where(eq(deliverables.id, current.id));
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
