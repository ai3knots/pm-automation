// The timeline is only ever added to.
import { desc, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { agentSessions, projects, type RecordChange, staffUsers, timelineEntries } from "../db/schema";
import { FLOW_LABELS } from "../lib/agent";
import type { StaffDto, TimelineEntryDto } from "../lib/domain";
import { AppError } from "./errors";
import { endFactsFrom } from "./memory/facts";
import { interactionCreate, parse, parseId } from "./validation";

export async function requireProject(db: Db, projectId: string) {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, parseId(projectId)));
  if (!project) throw new AppError(404, "Project not found");
  return project.id;
}

/** Newest first. Includes internal entries, so this is for staff only. */
export async function listTimeline(db: Db, projectId: string): Promise<TimelineEntryDto[]> {
  const rows = await db
    .select({ entry: timelineEntries, staffName: staffUsers.name, flow: agentSessions.flow })
    .from(timelineEntries)
    .leftJoin(staffUsers, eq(timelineEntries.recordedByStaffId, staffUsers.id))
    .leftJoin(agentSessions, eq(timelineEntries.agentSessionId, agentSessions.id))
    .where(eq(timelineEntries.projectId, await requireProject(db, projectId)))
    .orderBy(desc(timelineEntries.occurredAt), desc(timelineEntries.recordedAt));

  const correctedBy = new Map(
    rows.flatMap(({ entry }) =>
      entry.correctsEntryId ? [[entry.correctsEntryId, entry.id] as const] : [],
    ),
  );

  return rows.map(({ entry, staffName, flow }) => ({
    id: entry.id,
    occurredAt: entry.occurredAt.toISOString(),
    recordedAt: entry.recordedAt.toISOString(),
    recordedBy: flow ? `Voice agent, ${FLOW_LABELS[flow].toLowerCase()}` : (staffName ?? "System"),
    kind: entry.kind,
    summary: entry.summary,
    clientSafe: entry.clientSafe,
    taskId: entry.taskId,
    correctsEntryId: entry.correctsEntryId,
    correctedById: correctedBy.get(entry.id) ?? null,
  }));
}

/** Adds a call, email, message or note, or a correction of an earlier entry. */
export async function logInteraction(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const { occurredAt = new Date(), ...values } = parse(interactionCreate, input);
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    if (values.correctsEntryId) {
      const [original] = await tx
        .select({ projectId: timelineEntries.projectId })
        .from(timelineEntries)
        .where(eq(timelineEntries.id, values.correctsEntryId));
      if (original?.projectId !== id) {
        throw new AppError(400, "The entry being corrected is not on this project");
      }
    }
    const [entry] = await tx
      .insert(timelineEntries)
      .values({ ...values, projectId: id, occurredAt, recordedByType: "staff", recordedByStaffId: actor.id })
      // The only possible conflict is a second correction of the same entry.
      .onConflictDoNothing()
      .returning({ id: timelineEntries.id });
    if (!entry) throw new AppError(409, "That entry has already been corrected");
    if (values.correctsEntryId) await endFactsFrom(tx, values.correctsEntryId, "The entry it came from was corrected");
    return { id: entry.id };
  });
}

/** Writes the automatic, internal entry that keeps old and new values. */
export async function recordChange(
  db: Db,
  actor: StaffDto,
  projectId: string,
  summary: string,
  changes?: RecordChange[],
  taskId?: string,
) {
  await db.insert(timelineEntries).values({
    projectId,
    taskId,
    occurredAt: new Date(),
    recordedByType: "staff",
    recordedByStaffId: actor.id,
    kind: "record_change",
    summary,
    changes,
  });
}

/** The fields in `values` that differ from `current`. */
export function diff<T extends object>(
  entity: RecordChange["entity"],
  entityId: string,
  current: T,
  values: Partial<T>,
  fields: readonly (keyof T & string)[],
): RecordChange[] {
  return fields
    .filter((field) => values[field] !== undefined && values[field] !== current[field])
    .map((field) => ({
      entity,
      entityId,
      field,
      from: current[field] as RecordChange["from"],
      to: (values[field] ?? null) as RecordChange["to"],
    }));
}
