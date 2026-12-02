import { and, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { deliverableVersions, versionEvents } from "../db/schema";
import type { DeliverableStatus } from "../lib/domain";

/** Whether the client has ever had any version of a deliverable. */
export async function hasReachedClient(
  db: Db,
  deliverable: { id: string; status: DeliverableStatus },
) {
  // The statuses cover deliverables that were with the client before review existed.
  if (["with_client", "changes_requested", "approved"].includes(deliverable.status)) return true;
  const sent = await db
    .select({ id: versionEvents.id })
    .from(versionEvents)
    .innerJoin(deliverableVersions, eq(versionEvents.versionId, deliverableVersions.id))
    .where(
      and(
        eq(deliverableVersions.deliverableId, deliverable.id),
        eq(versionEvents.kind, "sent_to_client"),
      ),
    )
    .limit(1);
  return sent.length > 0;
}
