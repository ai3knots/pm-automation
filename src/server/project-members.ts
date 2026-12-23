import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { projectMembers, projects, staffUsers, taskMembers, tasks } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { type Actor, can } from "../lib/rbac";
import { CLOSED_STAGES } from "../lib/task-board";
import { ensureActor } from "./access";
import { requireActiveStaff } from "./assignees";
import { AppError } from "./errors";
import { joined, requireProjectView } from "./project-access";
import { recordChange } from "./timeline";
import { parse, parseId } from "./validation";
import { projectMemberRemove, projectMembersAdd } from "./validation-tasks";

export type ProjectMemberDto = {
  id: string;
  name: string;
  email: string;
  role: string;
  department: string | null;
  addedAt: string;
  addedById: string | null;
  openCards: number;
};

export async function listProjectMembers(
  db: Db,
  actorOrDto: Actor | StaffDto,
  projectId: string,
): Promise<ProjectMemberDto[]> {
  const actor = await ensureActor(db, actorOrDto);
  const id = await requireProjectView(db, actor, projectId);

  const rows = await db
    .select({
      id: staffUsers.id,
      name: staffUsers.name,
      email: staffUsers.email,
      role: staffUsers.role,
      department: staffUsers.department,
      addedAt: projectMembers.addedAt,
      addedById: projectMembers.addedById,
    })
    .from(projectMembers)
    .innerJoin(staffUsers, eq(projectMembers.staffId, staffUsers.id))
    .where(eq(projectMembers.projectId, id))
    .orderBy(asc(staffUsers.name), asc(staffUsers.id));

  const openCounts = await db
    .select({
      staffId: tasks.assigneeId,
      openCards: sql<number>`count(*)::int`,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, id),
        isNull(tasks.archivedAt),
        notInArray(tasks.stage, [...CLOSED_STAGES]),
      ),
    )
    .groupBy(tasks.assigneeId);

  const countMap = new Map(openCounts.map((r) => [r.staffId, r.openCards]));
  return rows.map((r) => ({
    ...r,
    addedAt: r.addedAt.toISOString(),
    openCards: countMap.get(r.id) ?? 0,
  }));
}

/** The team, and for whoever may change it, everyone who could be added. */
export async function getProjectTeam(db: Db, actorOrDto: Actor | StaffDto, projectId: string) {
  const actor = await ensureActor(db, actorOrDto);
  const members = await listProjectMembers(db, actor, projectId);
  const canManage = can(actor, "projects.team.assign");
  const staff = canManage
    ? await db
        .select({ id: staffUsers.id, name: staffUsers.name })
        .from(staffUsers)
        .where(eq(staffUsers.isActive, true))
        .orderBy(asc(staffUsers.name), asc(staffUsers.id))
    : [];
  return { members, canManage, staff };
}

export async function addProjectMembers(
  db: Db,
  actorOrDto: Actor | StaffDto,
  projectId: string,
  input: unknown,
): Promise<ProjectMemberDto[]> {
  const { staffIds } = parse(projectMembersAdd, input);
  const uniqueIds = [...new Set(staffIds)];

  await db.transaction(async (tx) => {
    const actor = await ensureActor(tx, actorOrDto);
    const id = await requireProjectView(tx, actor, projectId);
    if (!can(actor, "projects.team.assign") && !can(actor, "tasks.manage")) {
      throw new AppError(403, "You do not have permission to add project members");
    }

    const [proj] = await tx
      .select({ archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, id));
    if (!proj || proj.archivedAt !== null) {
      throw new AppError(404, "Project not found");
    }

    const names = new Map<string, string>();
    for (const staffId of uniqueIds) {
      const person = await requireActiveStaff(tx, staffId);
      names.set(staffId, person.name);
    }

    const inserted = await tx
      .insert(projectMembers)
      .values(uniqueIds.map((staffId) => ({ projectId: id, staffId, addedById: actor.id })))
      .onConflictDoNothing()
      .returning({ staffId: projectMembers.staffId });

    if (inserted.length > 0) {
      const addedNames = inserted
        .map((r) => names.get(r.staffId) ?? "unknown")
        .sort((a, b) => a.localeCompare(b));
      await recordChange(tx, actor, id, joined(addedNames));
    }
  });

  return listProjectMembers(db, actorOrDto, projectId);
}

export async function removeProjectMember(
  db: Db,
  actorOrDto: Actor | StaffDto,
  projectId: string,
  staffId: string,
  input: unknown = {},
): Promise<{ removed: true; reassignedCount: number }> {
  const targetId = parseId(staffId);
  const { reassignToId } = input ? parse(projectMemberRemove, input) : {};

  return db.transaction(async (tx) => {
    const actor = await ensureActor(tx, actorOrDto);
    const id = await requireProjectView(tx, actor, projectId);
    if (!can(actor, "projects.team.assign") && !can(actor, "tasks.manage")) {
      throw new AppError(403, "You do not have permission to remove project members");
    }

    const [membership] = await tx
      .select({ staffId: projectMembers.staffId })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, id), eq(projectMembers.staffId, targetId)));
    if (!membership) {
      throw new AppError(404, "Staff member is not on this project");
    }

    const [person] = await tx
      .select({ id: staffUsers.id, name: staffUsers.name })
      .from(staffUsers)
      .where(eq(staffUsers.id, targetId));

    const openOwned = await tx
      .select({ id: tasks.id, title: tasks.title })
      .from(tasks)
      .where(
        and(
          eq(tasks.projectId, id),
          eq(tasks.assigneeId, targetId),
          isNull(tasks.archivedAt),
          notInArray(tasks.stage, [...CLOSED_STAGES]),
        ),
      )
      .orderBy(asc(tasks.id))
      .for("update");

    if (openOwned.length > 0) {
      if (!reassignToId) {
        throw new AppError(
          409,
          `Member still owns ${openOwned.length} open card(s) on this project; provide reassignToId to reassign them before removal`,
        );
      }
      if (reassignToId === targetId) {
        throw new AppError(400, "Cannot reassign open cards to the member being removed");
      }
      const replacement = await requireActiveStaff(tx, reassignToId);
      await tx
        .insert(projectMembers)
        .values({ projectId: id, staffId: reassignToId, addedById: actor.id })
        .onConflictDoNothing();

      await tx
        .update(tasks)
        .set({ assigneeId: reassignToId, updatedAt: new Date() })
        .where(inArray(tasks.id, openOwned.map((t) => t.id)));

      for (const card of openOwned) {
        await recordChange(
          tx,
          actor,
          id,
          `Task "${card.title}": Owner changed from ${person?.name ?? "unknown"} to ${replacement.name}`,
          [
            {
              entity: "task",
              entityId: card.id,
              field: "assigneeId",
              from: targetId,
              to: reassignToId,
            },
          ],
          card.id,
        );
      }
    }

    const projectTaskIds = (
      await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, id))
    ).map((t) => t.id);

    if (projectTaskIds.length > 0) {
      await tx
        .delete(taskMembers)
        .where(and(eq(taskMembers.staffId, targetId), inArray(taskMembers.taskId, projectTaskIds)));
    }

    await tx
      .delete(projectMembers)
      .where(and(eq(projectMembers.projectId, id), eq(projectMembers.staffId, targetId)));

    await recordChange(
      tx,
      actor,
      id,
      `${person?.name ?? "Member"} was removed from the project`,
    );

    return { removed: true, reassignedCount: openOwned.length };
  });
}
