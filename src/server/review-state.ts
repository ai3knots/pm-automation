// Reading where each client-facing task's current version stands, from its history.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { taskVersions, tasks, versionEvents } from "../db/schema";
import { type ClientStatus, effective, isClientDecision } from "../lib/client-task";
import type { ReviewKind, ReviewState } from "../lib/domain";

export { effective, isClientDecision };

/** The events on the current version of each piece of work, oldest first. */
export async function currentVersionEvents(db: Db, taskIds: string[]) {
  const byTask = new Map<string, ReviewKind[]>();
  if (taskIds.length === 0) return byTask;
  const rows = await db
    .select({ taskId: tasks.id, kind: versionEvents.kind })
    .from(versionEvents)
    .innerJoin(taskVersions, eq(versionEvents.versionId, taskVersions.id))
    .innerJoin(
      tasks,
      and(
        eq(taskVersions.taskId, tasks.id),
        eq(taskVersions.number, tasks.version),
      ),
    )
    .where(inArray(tasks.id, taskIds))
    .orderBy(asc(versionEvents.sequence));
  for (const row of rows) {
    byTask.set(row.taskId, [...(byTask.get(row.taskId) ?? []), row.kind]);
  }
  return byTask;
}

export function reviewState(status: ClientStatus, events: ReviewKind[] = []): ReviewState | null {
  const standing = effective(events, (kind) => kind);
  const last = standing.at(-1);
  if (!last) return null;
  if (last === "client_approved") return "client_approved";
  if (last === "client_changes_requested") return "client_changes";
  if (standing.includes("sent_to_client")) return "sent";
  if (last === "returned") return "returned";
  // A submission or approval counts only while the version is still under review.
  if (status !== "internal_review") return "lapsed";
  return last === "approved" ? "ready_to_send" : "awaiting_review";
}
