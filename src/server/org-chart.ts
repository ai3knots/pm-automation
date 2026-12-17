import { eq, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import { staffUsers } from "@/db/schema";

import { AppError } from "./errors";

const MAX_ORG_DEPTH = 12;

/**
 * Resolves all direct and indirect report UUIDs (including dotted-line secondary managers)
 * in a single cycle-safe PostgreSQL recursive CTE.
 */
export async function getDownlineIds(db: Db, actorId: string): Promise<string[]> {
  const result = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE tree AS (
      SELECT id, ARRAY[id] AS path, 1 AS depth
      FROM staff_users
      WHERE reports_to_id = ${actorId}
      UNION
      SELECT sm.staff_id AS id, ARRAY[sm.staff_id] AS path, 1 AS depth
      FROM staff_secondary_managers sm
      WHERE sm.manager_id = ${actorId}
      UNION ALL
      SELECT u.id, t.path || u.id, t.depth + 1
      FROM staff_users u
      JOIN tree t ON u.reports_to_id = t.id
      WHERE t.depth < ${MAX_ORG_DEPTH} AND NOT (u.id = ANY(t.path))
    )
    SELECT DISTINCT id FROM tree
  `);
  return result.rows.map((r) => r.id);
}

/** Returns `[actorId, ...downlineIds]` deduplicated. */
export async function getTeamIds(db: Db, actorId: string): Promise<string[]> {
  const downline = await getDownlineIds(db, actorId);
  return Array.from(new Set([actorId, ...downline]));
}

/**
 * Validates that setting `staffId.reportsToId = newManagerId` will not create a cycle
 * or exceed `MAX_ORG_DEPTH`, using a transaction-scoped advisory lock to prevent races.
 */
export async function assertNoOrgCycle(
  tx: Db,
  staffId: string,
  newManagerId: string | null,
): Promise<void> {
  if (!newManagerId) return;
  if (newManagerId === staffId) {
    throw new AppError(400, "A staff member cannot report to themselves");
  }

  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('staff_org_chart'))`);

  const [mgr] = await tx
    .select({ id: staffUsers.id, isActive: staffUsers.isActive })
    .from(staffUsers)
    .where(eq(staffUsers.id, newManagerId));
  if (!mgr) throw new AppError(404, "Selected manager was not found");

  const ancestors = await tx.execute<{ id: string; depth: number }>(sql`
    WITH RECURSIVE up AS (
      SELECT id, reports_to_id, ARRAY[id] AS path, 1 AS depth
      FROM staff_users
      WHERE id = ${newManagerId}
      UNION ALL
      SELECT u.id, u.reports_to_id, up.path || u.id, up.depth + 1
      FROM staff_users u
      JOIN up ON u.id = up.reports_to_id
      WHERE up.depth < ${MAX_ORG_DEPTH} AND NOT (u.id = ANY(up.path))
    )
    SELECT id, depth FROM up
  `);

  if (ancestors.rows.some((row) => row.id === staffId)) {
    throw new AppError(400, "Circular reporting hierarchy is not allowed");
  }
  const maxDepth = ancestors.rows.reduce((max, r) => Math.max(max, r.depth), 0);
  if (maxDepth >= MAX_ORG_DEPTH) {
    throw new AppError(400, `Reporting hierarchy cannot exceed ${MAX_ORG_DEPTH} levels`);
  }
}
