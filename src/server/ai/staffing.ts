// Who a piece of work goes to, and how loaded everyone is. Decided in code, never by the AI.
import { asc, eq, notInArray, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { staffUsers, tasks } from "../../db/schema";
import { type Candidate, departmentFor } from "../../lib/ai-assignment";
import { type Department, departmentsLedBy, needsDepartment, type StaffRole } from "../../lib/roles";

type Card = typeof tasks.$inferSelect;
export type Load = { openCards: number; openHours: number; overdue: number };

/**
 * Whether the card is already with a department head or someone on a team. The head decides who
 * does the work, so the AI leaves a card like that alone.
 */
export const withTheTeam = (ownerRole: StaffRole) => needsDepartment(ownerRole) || departmentsLedBy(ownerRole).length > 0;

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

/** Whoever leads the department, to do the work or hand it on. */
export async function headOf(db: Db, department: Department) {
  const people = await db
    .select({ id: staffUsers.id, name: staffUsers.name, role: staffUsers.role })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true))
    .orderBy(asc(staffUsers.createdAt), asc(staffUsers.id));
  return people.find((p) => departmentsLedBy(p.role).includes(department)) ?? null;
}

/** The head this piece of client work goes to. Null when a person has to decide. */
export async function headFor(db: Db, card: Pick<Card, "clientType" | "title">): Promise<Candidate | null> {
  const department = card.clientType ? departmentFor(card.clientType, card.title) : null;
  const head = department ? await headOf(db, department) : null;
  return department && head ? { id: head.id, name: head.name, department } : null;
}
