// "Get project status": the one operation screens use today and agents can use later.
import { and, desc, eq, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import { deliverables, timelineEntries } from "../db/schema";
import type { ProjectStatusDto } from "../lib/domain";
import { blockers, clientSafe, listDeliverables } from "./deliverables";
import { getProject } from "./projects";
import { businessTimeZone } from "./time-zone";

const RECENT_ENTRIES = 5;

export async function getProjectStatus(
  db: Db,
  projectId: string,
  now = new Date(),
): Promise<ProjectStatusDto> {
  const project = await getProject(db, projectId);
  const correction = alias(timelineEntries, "correction");

  const recent = await db
    .select({
      id: timelineEntries.id,
      occurredAt: timelineEntries.occurredAt,
      kind: timelineEntries.kind,
      summary: timelineEntries.summary,
    })
    .from(timelineEntries)
    .where(
      and(
        eq(timelineEntries.projectId, project.id),
        eq(timelineEntries.clientSafe, true),
        // A corrected entry is out of date, even if the correction is internal.
        notExists(
          db
            .select({ one: sql`1` })
            .from(correction)
            .where(eq(correction.correctsEntryId, timelineEntries.id)),
        ),
      ),
    )
    .orderBy(desc(timelineEntries.occurredAt), desc(timelineEntries.recordedAt))
    .limit(RECENT_ENTRIES);

  // The latest of any change to the project, its deliverables or its timeline.
  const {
    rows: [latest],
  } = await db.execute<{ at: string | null }>(sql`
    select greatest(
      (select max(${deliverables.updatedAt}) from ${deliverables}
        where ${deliverables.projectId} = ${project.id}),
      (select max(${timelineEntries.recordedAt}) from ${timelineEntries}
        where ${timelineEntries.projectId} = ${project.id})
    ) as at`);

  const lastUpdatedAt = new Date(
    Math.max(Date.parse(project.updatedAt), latest.at ? new Date(latest.at).getTime() : 0),
  );

  const current = await listDeliverables(db, project.id, { now });
  const [bottleneck] = blockers(current);

  return {
    project,
    deliverables: current.map(clientSafe),
    bottleneck: bottleneck ? clientSafe(bottleneck) : null,
    recentClientSafeEntries: recent.map((e) => ({ ...e, occurredAt: e.occurredAt.toISOString() })),
    lastUpdatedAt: lastUpdatedAt.toISOString(),
    timeZone: businessTimeZone(),
  };
}
