// Who answers for a book's client: its PM and account managers, and the admins. The
// same rule as deciding a voice agent's suggestions (see agent/proposals.ts).
import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { projectAccountManagers, projects } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { isAdmin, managesAccounts } from "../lib/roles";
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

/** The project's PM or one of its account managers, or an admin. */
export async function answersForClient(db: Db, actor: StaffDto, projectId: string) {
  if (isAdmin(actor.role)) return true;
  return managesAccounts(actor.role) && (await isOnBookTeam(db, projectId, actor.id));
}

/** Returns the project's ID, or refuses anyone who does not answer for its client. */
export async function requireAccountTeam(db: Db, actor: StaffDto, projectId: string, doing: string) {
  const id = parseId(projectId);
  if (!(await answersForClient(db, actor, id))) {
    throw new AppError(403, `Only the project’s PM or AM, or an admin, can ${doing}`);
  }
  return id;
}
