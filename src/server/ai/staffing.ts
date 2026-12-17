// Who could take a piece of work, and how loaded everyone is. Decided in code, never by the AI.
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { roles, staffUserRoles, staffUsers, tasks } from "../../db/schema";
import { type Candidate, REASSIGN_MARGIN_HOURS, WORK_DEPARTMENT } from "../../lib/ai-assignment";
import { AUTOPILOT_LIMITS } from "../../lib/ai-autopilot";
import type { ClientWorkType } from "../../lib/domain";

type Card = typeof tasks.$inferSelect;
export type Load = { openCards: number; openHours: number; overdue: number };

const PRODUCTION_ROLES = ["employee", "production_member"] as const;
export const isProduction = (role: string) => (PRODUCTION_ROLES as readonly string[]).includes(role);

/** Open cards, hours and overdue cards for everyone who has any. */
export async function staffLoads(db: Db, today: string) {
  const rows = await db
    .select({
      staffId: tasks.assigneeId,
      openCards: sql<number>`count(*)::int`,
      openHours: sql<number>`coalesce(sum(${tasks.estimatedHours}), 0)::float`,
      overdue: sql<number>`count(*) filter (where ${tasks.dueDate} < ${today})::int`,
    })
    .from(tasks)
    .where(notInArray(tasks.stage, ["completed", "cancelled"]))
    .groupBy(tasks.assigneeId);
  return new Map<string, Load>(
    rows.map((r) => [r.staffId, { openCards: r.openCards, openHours: r.openHours, overdue: r.overdue }]),
  );
}

export const loadOf = (loads: Map<string, Load>, id: string): Load =>
  loads.get(id) ?? { openCards: 0, openHours: 0, overdue: 0 };

/**
 * The people who may be given this card: active, in the production pool, in the
 * department that does this kind of work, and with room under the ceiling.
 */
export async function candidatesFor(
  db: Db,
  card: Pick<Card, "id" | "projectId" | "clientType" | "estimatedHours" | "assigneeId">,
  loads: Map<string, Load>,
): Promise<Candidate[]> {
  const type = card.clientType as ClientWorkType | null;
  const department = type ? WORK_DEPARTMENT[type] : null;
  if (!type || !department) return [];
  const rawPeople = await db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .innerJoin(staffUserRoles, eq(staffUserRoles.staffId, staffUsers.id))
    .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
    .where(
      and(
        eq(staffUsers.isActive, true),
        eq(roles.inProductionPool, true),
        eq(staffUsers.department, department),
      ),
    );
  const people = Array.from(new Map(rawPeople.map((p) => [p.id, p])).values());
  const current = loadOf(loads, card.assigneeId).openHours;
  const ceiling = AUTOPILOT_LIMITS.workloadCeilingHours;
  const room = people.filter((p) => {
    if (p.id === card.assigneeId) return false;
    const hours = loadOf(loads, p.id).openHours;
    if (hours + Number(card.estimatedHours) > ceiling) return false;
    // Moving work off someone overloaded must leave it with someone clearly lighter.
    return current < ceiling || hours + REASSIGN_MARGIN_HOURS <= current;
  });
  if (room.length === 0) return [];

  const here = await db
    .select({ staffId: tasks.assigneeId, n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(eq(tasks.projectId, card.projectId), inArray(tasks.assigneeId, room.map((p) => p.id))))
    .groupBy(tasks.assigneeId);
  const finished = await db
    .select({ staffId: tasks.assigneeId, n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(
      and(
        eq(tasks.clientType, type),
        eq(tasks.stage, "completed"),
        inArray(tasks.assigneeId, room.map((p) => p.id)),
      ),
    )
    .groupBy(tasks.assigneeId);
  return room.map((p) => ({
    id: p.id,
    name: p.name,
    department,
    ...loadOf(loads, p.id),
    onThisBook: here.find((r) => r.staffId === p.id)?.n ?? 0,
    finishedOfThisKind: finished.find((r) => r.staffId === p.id)?.n ?? 0,
  }));
}
