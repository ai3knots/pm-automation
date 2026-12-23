// Who is on a project. Visibility is governed by the actor's RBAC scope on `projects.read`.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { projectAccountManagers, projectMembers, projects, staffUsers } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import type { Actor } from "../lib/rbac";
import { ensureActor, openableProjectsWhere, visibleProjectsWhere } from "./access";
import { AppError } from "./errors";
import { parseId } from "./validation";

export async function isProjectMember(db: Db, projectId: string, staffId: string) {
  const [row] = await db
    .select({ staffId: projectMembers.staffId })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.staffId, staffId)));
  return row !== undefined;
}

/** Returns the project's ID. To someone not allowed to see it, it does not exist. */
export async function requireProjectView(db: Db, actorOrDto: Actor | StaffDto, projectId: string) {
  const id = parseId(projectId);
  const actor = await ensureActor(db, actorOrDto);
  const vis = await visibleProjectsWhere(db, actor, "projects.read");
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(vis ? and(eq(projects.id, id), vis) : eq(projects.id, id));
  if (!row) throw new AppError(404, "Project not found");
  return row.id;
}

/** Refuses a project this person may not open, as if it did not exist. Every project API route asks this first. */
export async function requireOpenProject(db: Db, actor: Actor, projectId: string) {
  const id = parseId(projectId);
  const where = await openableProjectsWhere(db, actor);
  const [row] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), where));
  if (!row) throw new AppError(404, "Project not found");
}

/**
 * Puts people on a project. Returns the names of those this is news about: not
 * on it before, and not its PM or one of its account managers.
 */
export async function joinProject(db: Db, projectId: string, staffIds: string[]) {
  if (staffIds.length === 0) return [];
  const added = await db
    .insert(projectMembers)
    .values([...new Set(staffIds)].map((staffId) => ({ projectId, staffId })))
    .onConflictDoNothing()
    .returning({ staffId: projectMembers.staffId });
  if (added.length === 0) return [];

  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const others = await db
    .select({ staffId: projectAccountManagers.staffId })
    .from(projectAccountManagers)
    .where(eq(projectAccountManagers.projectId, projectId));
  const team = new Set([project.pmId, project.amId, ...others.map((o) => o.staffId)]);
  const news = added.map((a) => a.staffId).filter((id) => !team.has(id));
  if (news.length === 0) return [];
  const people = await db
    .select({ name: staffUsers.name })
    .from(staffUsers)
    .where(inArray(staffUsers.id, news))
    .orderBy(asc(staffUsers.name));
  return people.map((person) => person.name);
}

/** How the timeline says that people were brought onto a project. */
export const joined = (names: string[]) => `${names.join(", ")} joined the project`;
