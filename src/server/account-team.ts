// Who answers for a book's client: controlled by `client_comms.write` + `visibleProjectsWhere`.
import { and, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { projects } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { type Actor, can } from "../lib/rbac";
import { ensureActor, visibleProjectsWhere } from "./access";
import { AppError } from "./errors";
import { parseId } from "./validation";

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
