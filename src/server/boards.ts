// What the boards across projects show. Reads only, for account management.
// Moving a card uses the same services as everywhere else.
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { staffUsers, tasks } from "../db/schema";
import { AUTOPILOT_LIMITS } from "../lib/ai-autopilot";
import type { BoardProjectDto } from "../lib/board";
import { dateIn } from "../lib/dates";
import { isOnAccountTeam, type StaffDto } from "../lib/domain";
import { type Actor, can, scopeOf } from "../lib/rbac";
import { ensureActor } from "./access";
import { staffLoads } from "./ai/staffing";
import { blockers, listClientWork } from "./client-tasks";
import { healthSummaries } from "./health";
import { getTeamIds } from "./org-chart";
import { listProjects } from "./projects";
import { compareCards, readableBy, selectTasks, type TaskWithMetaDto } from "./tasks";
import { businessTimeZone } from "./time-zone";
import { compareUrgency } from "./urgency";

export type BoardScope = "client" | "all" | "internal";

export type WorkloadStaffDto = {
  id: string;
  name: string;
  department: string | null;
  openCards: number;
  openHours: number;
  overdue: number;
};

export type WorkloadStripDto = {
  ceilingHours: number;
  staff: WorkloadStaffDto[];
};

export async function listBoardProjects(
  db: Db,
  staff: Actor | StaffDto,
  { mine = false, clientId }: { mine?: boolean; clientId?: string } = {},
): Promise<BoardProjectDto[]> {
  const projects = await listProjects(db, { clientId, mineFor: mine ? staff.id : undefined });
  const clientWork = await listClientWork(
    db,
    projects.map((p) => p.id),
  );
  const health = await healthSummaries(
    db,
    projects.map((p) => p.id),
  );
  return projects
    .map((project) => {
      const own = clientWork.filter((d) => d.projectId === project.id);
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
 * Operations board tasks on live projects.
 * Supports `scope: "client" | "all" | "internal"` and `needsAssignment` triage filter.
 */
export async function listClientTasks(
  db: Db,
  staff: Actor | StaffDto,
  {
    mine = false,
    scope = "client",
    needsAssignment = false,
  }: { mine?: boolean; scope?: BoardScope; needsAssignment?: boolean } = {},
): Promise<{ tasks: TaskWithMetaDto[] }> {
  const actor = await ensureActor(db, staff);
  const projects = (await listProjects(db)).filter(
    (p) => p.state === "active" || p.state === "on_hold",
  );
  if (projects.length === 0) return { tasks: [] };
  const byId = new Map(projects.map((p) => [p.id, p]));
  const scopeFilter =
    scope === "client"
      ? isNotNull(tasks.clientType)
      : scope === "internal"
        ? isNull(tasks.clientType)
        : undefined;
  const readWhere = await readableBy(db, actor);
  const cards = await selectTasks(
    db,
    and(inArray(tasks.projectId, [...byId.keys()]), scopeFilter, readWhere),
    { actor },
  );
  return {
    tasks: cards
      .filter((card) => {
        const proj = byId.get(card.projectId)!;
        if (mine && !isOnAccountTeam(proj, actor.id) && card.ownerId !== actor.id) {
          return false;
        }
        if (needsAssignment) {
          const ownedByManager = card.ownerId === proj.pmId || card.ownerId === proj.amId;
          if (card.members.length > 0 && !ownedByManager) return false;
        }
        return true;
      })
      .sort(compareCards),
  };
}

/**
 * Workload strip for the Global Operations Board, reusing `staffLoads()`.
 */
export async function getWorkloadStrip(
  db: Db,
  actorOrDto: Actor | StaffDto,
  now = new Date(),
): Promise<WorkloadStripDto> {
  const actor = await ensureActor(db, actorOrDto);
  const readScope = scopeOf(actor, "staff.read");
  const today = dateIn(businessTimeZone(), now);
  const loads = await staffLoads(db, today);

  let allowedIds: string[] | null = null;
  if (readScope === "all" || can(actor, "tasks.manage", "assigned")) {
    allowedIds = null;
  } else if (readScope === "downline") {
    allowedIds = await getTeamIds(db, actor.id);
    if (allowedIds.length === 0) {
      return { ceilingHours: AUTOPILOT_LIMITS.workloadCeilingHours, staff: [] };
    }
  } else {
    allowedIds = [actor.id];
  }

  const people = await db
    .select({
      id: staffUsers.id,
      name: staffUsers.name,
      department: staffUsers.department,
    })
    .from(staffUsers)
    .where(
      and(
        eq(staffUsers.isActive, true),
        allowedIds ? inArray(staffUsers.id, allowedIds) : undefined,
      ),
    )
    .orderBy(asc(staffUsers.name));

  return {
    ceilingHours: AUTOPILOT_LIMITS.workloadCeilingHours,
    staff: people.map((p) => {
      const load = loads.get(p.id) ?? { openCards: 0, openHours: 0, overdue: 0 };
      return {
        id: p.id,
        name: p.name,
        department: p.department,
        openCards: load.openCards,
        openHours: load.openHours,
        overdue: load.overdue,
      };
    }),
  };
}
