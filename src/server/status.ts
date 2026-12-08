// "Get project status": the one operation screens use today and agents can use later.
import { and, desc, eq, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import { tasks, timelineEntries } from "../db/schema";
import type { ProjectDto, ProjectStatusDto, StatusProjectDto } from "../lib/domain";
import { blockers, clientSafe, isClientWork, listDeliverables } from "./deliverables";
import { listPackagePlans } from "./plans";
import { getProject } from "./projects";
import { businessTimeZone } from "./time-zone";

const RECENT_ENTRIES = 5;

/** The newest entries marked safe to repeat to the client, leaving out corrected ones. */
export async function listClientSafeEntries(db: Db, projectId: string) {
  const correction = alias(timelineEntries, "correction");
  const entries = await db
    .select({
      id: timelineEntries.id,
      occurredAt: timelineEntries.occurredAt,
      kind: timelineEntries.kind,
      summary: timelineEntries.summary,
    })
    .from(timelineEntries)
    .where(
      and(
        eq(timelineEntries.projectId, projectId),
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
  return entries.map((e) => ({ ...e, occurredAt: e.occurredAt.toISOString() }));
}

/** Picked field by field, so that nothing new about a project reaches status by itself. */
function statusProject(project: ProjectDto): StatusProjectDto {
  return {
    id: project.id,
    clientId: project.clientId,
    clientName: project.clientName,
    bookTitle: project.bookTitle,
    genre: project.genre,
    package: project.package,
    revisionPolicy: project.revisionPolicy,
    revisionRounds: project.revisionRounds,
    platforms: project.platforms,
    inclusions: project.inclusions,
    pmId: project.pmId,
    pmName: project.pmName,
    amId: project.amId,
    amName: project.amName,
    stage: project.stage,
    state: project.state,
    updatedAt: project.updatedAt,
  };
}

export async function getProjectStatus(
  db: Db,
  projectId: string,
  now = new Date(),
): Promise<ProjectStatusDto> {
  const project = await getProject(db, projectId);
  const recent = await listClientSafeEntries(db, project.id);

  // The latest of any change to the project, its deliverables or its timeline.
  const {
    rows: [latest],
  } = await db.execute<{ at: string | null }>(sql`
    select greatest(
      (select max(${tasks.updatedAt}) from ${tasks}
        where ${tasks.projectId} = ${project.id} and ${isClientWork}),
      (select max(${timelineEntries.recordedAt}) from ${timelineEntries}
        where ${timelineEntries.projectId} = ${project.id})
    ) as at`);

  const lastUpdatedAt = new Date(
    Math.max(Date.parse(project.updatedAt), latest.at ? new Date(latest.at).getTime() : 0),
  );

  const current = await listDeliverables(db, project.id, { now });
  const [bottleneck] = blockers(current);

  const plans = await listPackagePlans(db, project.id);
  // One answer about the package: purchases replace anything typed in by hand.
  const manualCleared = {
    package: null,
    revisionPolicy: null,
    revisionRounds: null,
    platforms: null,
    inclusions: null,
  };

  return {
    project: { ...statusProject(project), ...(plans.length > 0 ? manualCleared : {}) },
    plans,
    deliverables: current.map(clientSafe),
    bottleneck: bottleneck ? clientSafe(bottleneck) : null,
    recentClientSafeEntries: recent,
    lastUpdatedAt: lastUpdatedAt.toISOString(),
    timeZone: businessTimeZone(),
  };
}
