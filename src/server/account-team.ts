// Who answers for a book's client: controlled by `client_comms.write` + `visibleProjectsWhere`.
import { and, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { projectAccountManagers, projects } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { type Actor, can } from "../lib/rbac";
import { ensureActor, visibleProjectsWhere } from "./access";
import { AppError } from "./errors";
import { parseId } from "./validation";

/** Whether this person is the book's PM or one of its account managers. */
export async function isOnBookTeam(db: Db, projectId: string, staffId: string) {
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) throw new AppError(404, "Project not found");
  if (project.pmId === staffId || project.amId === staffId) return true;
  const others = await db
    .select({ staffId: projectAccountManagers.staffId })
    .from(projectAccountManagers)
    .where(eq(projectAccountManagers.projectId, projectId));
  return others.some((other) => other.staffId === staffId);
}

/** Whether the actor can write client comms / act for the book's account team. */
export async function answersForClient(db: Db, actorOrDto: Actor | StaffDto, projectId: string) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "client_comms.write")) return false;
  const vis = await visibleProjectsWhere(db, actor, "client_comms.write");
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(vis ? and(eq(projects.id, projectId), vis) : eq(projects.id, projectId));
  return row !== undefined;
}

/** Returns the project's ID, or refuses anyone who does not answer for its client. */
export async function requireAccountTeam(
  db: Db,
  actorOrDto: Actor | StaffDto,
  projectId: string,
  doing: string,
) {
  const id = parseId(projectId);
  if (!(await answersForClient(db, actorOrDto, id))) {
    throw new AppError(403, `Only the project’s PM or AM, or an admin, can ${doing}`);
  }
  return id;
}
