// What the boards across projects show. Reads only, for account management.
// Moving a card uses the same services as everywhere else.
import { and, inArray, isNotNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { tasks } from "../db/schema";
import type { BoardProjectDto } from "../lib/board";
import { isOnAccountTeam, type StaffDto, type TaskDto } from "../lib/domain";
import { blockers, listDeliverables } from "./deliverables";
import { healthSummaries } from "./health";
import { listProjects } from "./projects";
import { compareCards, selectTasks } from "./tasks";
import { compareUrgency } from "./urgency";

export async function listBoardProjects(
  db: Db,
  staff: StaffDto,
  { mine = false, clientId }: { mine?: boolean; clientId?: string } = {},
): Promise<BoardProjectDto[]> {
  const projects = await listProjects(db, { clientId, mineFor: mine ? staff.id : undefined });
  const deliverables = await listDeliverables(
    db,
    projects.map((p) => p.id),
  );
  const health = await healthSummaries(
    db,
    projects.map((p) => p.id),
  );
  return projects
    .map((project) => {
      const own = deliverables.filter((d) => d.projectId === project.id);
      const blocking = blockers(own);
      return {
        project,
        bottleneck: blocking[0] ?? null,
        waiting: blocking.length,
        overdue: own.filter((d) => d.overdue).length,
        health: health.get(project.id)!,
      };
    })
    .sort(
      (a, b) =>
        // Most urgent first; projects nothing is waiting on go last.
        Number(!a.bottleneck) - Number(!b.bottleneck) ||
        (a.bottleneck && b.bottleneck ? compareUrgency(a.bottleneck, b.bottleneck) : 0) ||
        a.project.bookTitle.localeCompare(b.project.bookTitle),
    );
}

/**
 * Client work on every live project. "Mine" means I manage the project or its
 * account, or the card is mine.
 */
export async function listClientTasks(
  db: Db,
  staff: StaffDto,
  { mine = false }: { mine?: boolean } = {},
): Promise<{ tasks: TaskDto[] }> {
  const projects = (await listProjects(db)).filter(
    (p) => p.state === "active" || p.state === "on_hold",
  );
  if (projects.length === 0) return { tasks: [] };
  const byId = new Map(projects.map((p) => [p.id, p]));
  const cards = await selectTasks(
    db,
    and(inArray(tasks.projectId, [...byId.keys()]), isNotNull(tasks.clientType)),
    { actor: staff },
  );
  return {
    tasks: cards
      .filter(
        (card) =>
          !mine ||
          isOnAccountTeam(byId.get(card.projectId)!, staff.id) ||
          card.ownerId === staff.id,
      )
      .sort(compareCards),
  };
}
