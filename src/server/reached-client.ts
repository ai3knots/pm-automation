import { and, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { taskVersions, versionEvents } from "../db/schema";
import type { ClientStatus } from "../lib/domain";

/** Whether the client has ever had any version of this work. */
export async function hasReachedClient(
  db: Db,
  work: { id: string; status: ClientStatus },
) {
  // The statuses cover work that was with the client before review existed.
  if (["with_client", "changes_requested", "approved"].includes(work.status)) return true;
  const sent = await db
    .select({ id: versionEvents.id })
    .from(versionEvents)
    .innerJoin(taskVersions, eq(versionEvents.versionId, taskVersions.id))
    .where(
      and(
        eq(taskVersions.taskId, work.id),
        eq(versionEvents.kind, "sent_to_client"),
      ),
    )
    .limit(1);
  return sent.length > 0;
}
