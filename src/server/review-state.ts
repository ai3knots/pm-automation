// Reading where each deliverable's current version stands, from its history.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { deliverables, deliverableVersions, versionEvents } from "../db/schema";
import { effective, isClientDecision } from "../lib/client-task";
import type { DeliverableStatus, ReviewKind, ReviewState } from "../lib/domain";

export { effective, isClientDecision };

/** The events on each deliverable's current version, oldest first. */
export async function currentVersionEvents(db: Db, deliverableIds: string[]) {
  const byDeliverable = new Map<string, ReviewKind[]>();
  if (deliverableIds.length === 0) return byDeliverable;
  const rows = await db
    .select({ deliverableId: deliverables.id, kind: versionEvents.kind })
    .from(versionEvents)
    .innerJoin(deliverableVersions, eq(versionEvents.versionId, deliverableVersions.id))
    .innerJoin(
      deliverables,
      and(
        eq(deliverableVersions.deliverableId, deliverables.id),
        eq(deliverableVersions.number, deliverables.version),
      ),
    )
    .where(inArray(deliverables.id, deliverableIds))
    .orderBy(asc(versionEvents.sequence));
  for (const row of rows) {
    byDeliverable.set(row.deliverableId, [...(byDeliverable.get(row.deliverableId) ?? []), row.kind]);
  }
  return byDeliverable;
}

export function reviewState(status: DeliverableStatus, events: ReviewKind[] = []): ReviewState | null {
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
