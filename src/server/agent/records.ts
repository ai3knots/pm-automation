// What an agent writes itself: timeline entries in its own name, and follow-up
// tasks for a person. Always internal.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { projects, staffUsers, tasks, timelineEntries } from "../../db/schema";
import { dateIn, formatDate } from "../../lib/dates";
import { ADMIN_ROLES } from "../../lib/roles";
import { AppError } from "../errors";
import { joined, joinProject } from "../project-access";
import { businessTimeZone } from "../time-zone";
import type { SessionRow } from "./sessions";

export async function agentEntry(
  db: Db,
  session: SessionRow,
  summary: string,
  now: Date,
  kind: "record_change" | "call" = "record_change",
  taskId?: string,
) {
  await db.insert(timelineEntries).values({
    projectId: session.projectId,
    taskId,
    occurredAt: now,
    recordedByType: "agent",
    agentSessionId: session.id,
    kind,
    summary,
  });
}

/** Who picks up what an agent cannot: the project's PM, else its AM, else an admin. */
export async function whoHandles(db: Db, projectId: string) {
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const named = [project.pmId, project.amId].filter((id) => id !== null);
  const active = named.length
    ? await db
        .select()
        .from(staffUsers)
        .where(and(inArray(staffUsers.id, named), eq(staffUsers.isActive, true)))
    : [];
  const first = named.flatMap((id) => active.filter((s) => s.id === id))[0];
  if (first) return first;
  const [admin] = await db
    .select()
    .from(staffUsers)
    .where(and(inArray(staffUsers.role, [...ADMIN_ROLES]), eq(staffUsers.isActive, true)))
    .orderBy(asc(staffUsers.createdAt))
    .limit(1);
  if (!admin) throw new AppError(409, "There is nobody to hand this to");
  return admin;
}

/** A high priority card due today, so it is in front of someone at once. */
export async function followUp(db: Db, session: SessionRow, title: string, now: Date) {
  const assignee = await whoHandles(db, session.projectId);
  const dueDate = dateIn(businessTimeZone(), now);
  const [task] = await db
    .insert(tasks)
    .values({
      projectId: session.projectId,
      title,
      assigneeId: assignee.id,
      dueDate,
      priority: "high",
      estimatedHours: 0.5,
      agentSessionId: session.id,
    })
    .returning({ id: tasks.id });
  const record = (summary: string) =>
    agentEntry(db, session, summary, now, "record_change", task.id);
  await record(`Task added for ${assignee.name}: "${title}", due ${formatDate(dueDate)}`);
  const news = await joinProject(db, session.projectId, [assignee.id]);
  if (news.length > 0) await record(joined(news));
}
