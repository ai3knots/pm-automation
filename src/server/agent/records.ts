// What an agent writes itself: timeline entries in its own name, and follow-up
// tasks for a person. Always internal.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  projects,
  roles,
  staffUserRoles,
  staffUsers,
  taskMembers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import type { Contact } from "../../lib/agent";
import { dateIn, formatDate } from "../../lib/dates";
import type { CardOrigin } from "../../lib/june";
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

/**
 * Who picks up what an agent cannot: the one it is for, else the other of the
 * project's PM and AM, else an admin.
 */
export async function whoHandles(db: Db, projectId: string, contact: Contact = "project_manager") {
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const order =
    contact === "account_manager" ? [project.amId, project.pmId] : [project.pmId, project.amId];
  const named = order.filter((id) => id !== null);
  const active = named.length
    ? await db
        .select()
        .from(staffUsers)
        .where(and(inArray(staffUsers.id, named), eq(staffUsers.isActive, true)))
    : [];
  const first = named.flatMap((id) => active.filter((s) => s.id === id))[0];
  if (first) return first;
  const [admin] = await db
    .select({ staff: staffUsers })
    .from(staffUsers)
    .innerJoin(staffUserRoles, eq(staffUserRoles.staffId, staffUsers.id))
    .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
    .where(and(eq(roles.isSystemAdmin, true), eq(staffUsers.isActive, true)))
    .orderBy(asc(staffUsers.createdAt))
    .limit(1);
  if (!admin) throw new AppError(409, "There is nobody to hand this to");
  return admin.staff;
}

type FollowUp = {
  /** Whose it is. The PM unless said. */
  contact?: Contact;
  description?: string;
  /** Also put on the card. */
  alsoFor?: Contact;
  /** A client's own request comes back to June on a later call; a card for the team never does. */
  origin?: CardOrigin;
};

/** A high priority card due today, so it is in front of someone at once. */
export async function followUp(
  db: Db,
  session: SessionRow,
  title: string,
  now: Date,
  { contact, description, alsoFor, origin = "team" }: FollowUp = {},
) {
  const assignee = await whoHandles(db, session.projectId, contact);
  const other = alsoFor ? await whoHandles(db, session.projectId, alsoFor) : null;
  const members = other && other.id !== assignee.id ? [other.id] : [];
  const dueDate = dateIn(businessTimeZone(), now);
  const [task] = await db
    .insert(tasks)
    .values({
      projectId: session.projectId,
      title: title.slice(0, 200),
      description,
      assigneeId: assignee.id,
      dueDate,
      priority: "high",
      estimatedHours: 0.5,
      agentSessionId: session.id,
      agentOrigin: origin,
      internal: origin === "team",
    })
    .returning({ id: tasks.id });
  const record = (summary: string) =>
    agentEntry(db, session, summary, now, "record_change", task.id);
  await record(`Task added for ${assignee.name}: "${title}", due ${formatDate(dueDate)}`);
  if (members.length > 0) {
    await db.insert(taskMembers).values(members.map((staffId) => ({ taskId: task.id, staffId })));
  }
  const news = await joinProject(db, session.projectId, [assignee.id, ...members]);
  if (news.length > 0) await record(joined(news));
}
