// Who is on a project. Account management sees every project; everyone else only
// those they have been brought onto by being given a card or a deliverable there.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { projectAccountManagers, projectMembers, projects, staffUsers } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { managesAccounts } from "../lib/roles";
import { AppError } from "./errors";
import { requireProject } from "./timeline";

export async function isProjectMember(db: Db, projectId: string, staffId: string) {
  const [row] = await db
    .select({ staffId: projectMembers.staffId })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.staffId, staffId)));
  return row !== undefined;
}

/** Returns the project's ID. To someone not allowed to see it, it does not exist. */
export async function requireProjectView(db: Db, actor: StaffDto, projectId: string) {
  const id = await requireProject(db, projectId);
  if (!managesAccounts(actor.role) && !(await isProjectMember(db, id, actor.id))) {
    throw new AppError(404, "Project not found");
  }
  return id;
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
