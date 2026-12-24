// Cards the CRM raises by itself, such as a reminder. They belong to a person and
// work like any card, but the timeline says the CRM added them, not that person.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  projects,
  roles,
  staffUserRoles,
  staffUsers,
  taskMembers,
  tasks,
  timelineEntries,
} from "../db/schema";
import type { TaskPriority } from "../lib/task-board";
import { joinProject } from "./project-access";

export type SystemCard = {
  projectId: string;
  title: string;
  description: string;
  ownerId: string;
  /** Others who work on it too, such as the AM on an escalation to the PM. */
  memberIds?: string[];
  priority?: TaskPriority;
  /** YYYY-MM-DD */
  dueDate: string | null;
  /** Defaults to a quarter of an hour. */
  estimatedHours?: number;
  /** The client work this card is part of. */
  relatedTaskId?: string | null;
  /** Who the timeline says added it. Defaults to the CRM. */
  recordedBy?: "system" | "ai";
};

export async function addSystemCard(db: Db, card: SystemCard, now: Date) {
  const members = [...new Set(card.memberIds ?? [])].filter((id) => id !== card.ownerId);
  const [task] = await db
    .insert(tasks)
    .values({
      projectId: card.projectId,
      title: card.title.slice(0, 200),
      description: card.description,
      assigneeId: card.ownerId,
      createdById: card.ownerId,
      priority: card.priority ?? "medium",
      estimatedHours: card.estimatedHours ?? 0.25,
      internal: true,
      relatedTaskId: card.relatedTaskId ?? null,
      dueDate: card.dueDate,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: tasks.id });
  if (members.length > 0) {
    await db.insert(taskMembers).values(members.map((staffId) => ({ taskId: task.id, staffId })));
  }
  await joinProject(db, card.projectId, [card.ownerId, ...members]);
  await db.insert(timelineEntries).values({
    projectId: card.projectId,
    taskId: task.id,
    occurredAt: now,
    recordedByType: card.recordedBy ?? "system",
    kind: "record_change",
    summary: `Card added by ${card.recordedBy === "ai" ? "the AI assistant" : "the CRM"}: "${card.title}"`,
  });
  return task.id;
}

/** Who looks after a project: its PM and AM if they are active, and an admin if neither is. */
export async function projectPeople(db: Db, projectId: string) {
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const wanted = [project?.pmId, project?.amId].filter((id): id is string => !!id);
  const active = new Set(
    wanted.length
      ? (
          await db
            .select({ id: staffUsers.id })
            .from(staffUsers)
            .where(and(inArray(staffUsers.id, wanted), eq(staffUsers.isActive, true)))
        ).map((s) => s.id)
      : [],
  );
  const pmId = project?.pmId && active.has(project.pmId) ? project.pmId : null;
  const amId = project?.amId && active.has(project.amId) ? project.amId : null;
  const [admin] = await db
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .innerJoin(staffUserRoles, eq(staffUserRoles.staffId, staffUsers.id))
    .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
    .where(and(eq(roles.isSystemAdmin, true), eq(staffUsers.isActive, true)))
    .orderBy(asc(staffUsers.role), asc(staffUsers.createdAt))
    .limit(1);
  return { pmId, amId, adminId: admin?.id ?? null };
}
