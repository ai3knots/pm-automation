import { and, desc, eq, gte, lte, type SQL, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { brands, salesTargets, staffUsers } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { type Actor, can, scopeOf } from "../lib/rbac";
import { ensureActor } from "./access";
import { AppError } from "./errors";
import { parse, parseId } from "./validation";
import { salesTargetCreate, salesTargetUpdate } from "./validation-commercial";

function requireTargetAdmin(actor: Actor) {
  const scope = scopeOf(actor, "projects.financials.read");
  if (!actor.traits.isSystemAdmin && scope !== "all" && scope !== "downline") {
    throw new AppError(403, "Only managers or admins can manage sales targets");
  }
}

function validateScopeShape(values: {
  scope: "individual" | "team" | "brand" | "company";
  staffId?: string | null;
  team?: "front_sales" | "upsales" | null;
  brandId?: string | null;
  periodStart: string;
  periodEnd: string;
}) {
  if (values.periodEnd < values.periodStart) {
    throw new AppError(400, "periodEnd must be on or after periodStart");
  }
  if (values.scope === "individual" && !values.staffId) {
    throw new AppError(400, "Individual targets require staffId");
  }
  if (values.scope === "team" && (!values.team || values.staffId)) {
    throw new AppError(400, "Team targets require team and must not set staffId");
  }
  if (values.scope === "brand" && (!values.brandId || values.staffId)) {
    throw new AppError(400, "Brand targets require brandId and must not set staffId");
  }
  if (values.scope === "company" && (values.staffId || values.team || values.brandId)) {
    throw new AppError(400, "Company targets must not set staffId, team, or brandId");
  }
}

export async function listSalesTargets(
  db: Db,
  actorOrDto: Actor | StaffDto,
  filters: { periodStart?: string; periodEnd?: string; scope?: "individual" | "team" | "brand" | "company" } = {},
) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot view sales targets");
  }

  const clauses: SQL[] = [];
  if (filters.scope) clauses.push(eq(salesTargets.scope, filters.scope));
  if (filters.periodStart) clauses.push(gte(salesTargets.periodEnd, filters.periodStart));
  if (filters.periodEnd) clauses.push(lte(salesTargets.periodStart, filters.periodEnd));

  const rows = await db
    .select({
      target: salesTargets,
      staffName: staffUsers.name,
      brandName: brands.name,
    })
    .from(salesTargets)
    .leftJoin(staffUsers, eq(salesTargets.staffId, staffUsers.id))
    .leftJoin(brands, eq(salesTargets.brandId, brands.id))
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(desc(salesTargets.periodStart));

  return rows.map((r) => ({
    ...r.target,
    staffName: r.staffName,
    brandName: r.brandName,
    createdAt: r.target.createdAt.toISOString(),
    updatedAt: r.target.updatedAt.toISOString(),
  }));
}

export async function createSalesTarget(db: Db, actorOrDto: Actor | StaffDto, input: unknown) {
  const actor = await ensureActor(db, actorOrDto);
  requireTargetAdmin(actor);
  const values = parse(salesTargetCreate, input);
  validateScopeShape(values);

  const [row] = await db
    .insert(salesTargets)
    .values({
      scope: values.scope,
      staffId: values.staffId ?? null,
      team: values.team ?? null,
      brandId: values.brandId ?? null,
      metric: values.metric,
      periodStart: values.periodStart,
      periodEnd: values.periodEnd,
      targetValue: values.targetValue,
      createdById: actor.id,
    })
    .returning();

  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function updateSalesTarget(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
) {
  const actor = await ensureActor(db, actorOrDto);
  requireTargetAdmin(actor);
  const tid = parseId(id);
  const values = parse(salesTargetUpdate, input);

  const [current] = await db.select().from(salesTargets).where(eq(salesTargets.id, tid));
  if (!current) throw new AppError(404, "Sales target not found");

  const merged = {
    scope: values.scope ?? current.scope,
    staffId: values.staffId !== undefined ? values.staffId : current.staffId,
    team: values.team !== undefined ? values.team : current.team,
    brandId: values.brandId !== undefined ? values.brandId : current.brandId,
    periodStart: values.periodStart ?? current.periodStart,
    periodEnd: values.periodEnd ?? current.periodEnd,
  };
  validateScopeShape(merged);

  const [row] = await db
    .update(salesTargets)
    .set(values)
    .where(eq(salesTargets.id, tid))
    .returning();

  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteSalesTarget(db: Db, actorOrDto: Actor | StaffDto, id: string) {
  const actor = await ensureActor(db, actorOrDto);
  requireTargetAdmin(actor);
  const tid = parseId(id);
  const [deleted] = await db.delete(salesTargets).where(eq(salesTargets.id, tid)).returning();
  if (!deleted) throw new AppError(404, "Sales target not found");
  return { ok: true };
}

export type LeaderboardEntry = {
  staffId: string;
  staffName: string;
  role: string;
  collectedCents: number;
  clawbackCents: number;
  netCashCents: number;
  dealCount: number;
  targetValue: number | null;
  attainmentBps: number | null;
  expectedToDateCents: number | null;
  pacingBps: number | null;
  pacingStatus: "ahead" | "on_track" | "behind" | null;
};

/**
 * Single-query SQL clawback-aware Front/Upsell leaderboard with `attainmentBps` & pacing.
 */
export async function getLeaderboard(
  db: Db,
  actorOrDto: Actor | StaffDto,
  {
    team,
    periodStart,
    periodEnd,
    brandId,
    now = new Date(),
  }: {
    team?: "front_sales" | "upsales";
    periodStart: string;
    periodEnd: string;
    brandId?: string;
    now?: Date;
  },
): Promise<{ periodStart: string; periodEnd: string; elapsedRatio: number; entries: LeaderboardEntry[] }> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot view sales leaderboards");
  }

  const startMs = Date.parse(`${periodStart}T00:00:00Z`);
  const endMs = Date.parse(`${periodEnd}T23:59:59.999Z`);
  const totalMs = Math.max(1, endMs - startMs);
  const clampedNow = Math.min(Math.max(now.getTime(), startMs), endMs);
  const elapsedRatio = (clampedNow - startMs) / totalMs;

  const brandFilter = brandId ? sql`AND d.brand_id = ${parseId(brandId)}::uuid` : sql``;
  const dealKindCondition =
    team === "front_sales"
      ? sql`d.kind = 'front_sale'`
      : team === "upsales"
        ? sql`d.kind IN ('upsell', 'renewal')`
        : sql`TRUE`;
  const cashKindCondition =
    team === "front_sales"
      ? sql`p.kind = 'front_sale'`
      : team === "upsales"
        ? sql`p.kind = 'upsell'`
        : sql`p.kind IN ('front_sale', 'upsell')`;

  const res = await db.execute(sql`
    WITH split_agg AS (
      SELECT
        ps.staff_id,
        COALESCE(SUM(ps.amount_cents) FILTER (WHERE ${cashKindCondition}), 0)::integer AS collected_cents,
        COALESCE(SUM(ps.amount_cents) FILTER (WHERE p.kind IN ('refund', 'chargeback') AND ${dealKindCondition}), 0)::integer AS clawback_cents,
        COUNT(DISTINCT d.id) FILTER (WHERE ${cashKindCondition})::integer AS deal_count
      FROM payment_splits ps
      INNER JOIN payments p ON p.id = ps.payment_id
      INNER JOIN deals d ON d.id = p.deal_id
      WHERE p.approval_status = 'approved'
        AND p.occurred_at >= ${periodStart}::date
        AND p.occurred_at < (${periodEnd}::date + INTERVAL '1 day')
        ${brandFilter}
      GROUP BY ps.staff_id
    ),
    target_agg AS (
      SELECT
        st.staff_id,
        MAX(st.target_value)::integer AS target_value
      FROM sales_targets st
      WHERE st.scope = 'individual'
        AND st.metric = 'net_cash_collected'
        AND st.period_start <= ${periodEnd}::date
        AND st.period_end >= ${periodStart}::date
      GROUP BY st.staff_id
    )
    SELECT
      su.id AS staff_id,
      su.name AS staff_name,
      su.role::text AS role,
      COALESCE(sa.collected_cents, 0)::integer AS collected_cents,
      COALESCE(sa.clawback_cents, 0)::integer AS clawback_cents,
      (COALESCE(sa.collected_cents, 0) - COALESCE(sa.clawback_cents, 0))::integer AS net_cash_cents,
      COALESCE(sa.deal_count, 0)::integer AS deal_count,
      ta.target_value,
      CASE
        WHEN ta.target_value IS NOT NULL AND ta.target_value > 0
        THEN ROUND(((COALESCE(sa.collected_cents, 0) - COALESCE(sa.clawback_cents, 0))::numeric * 10000) / ta.target_value)::integer
        ELSE NULL
      END AS attainment_bps
    FROM staff_users su
    LEFT JOIN split_agg sa ON sa.staff_id = su.id
    LEFT JOIN target_agg ta ON ta.staff_id = su.id
    WHERE sa.staff_id IS NOT NULL OR ta.staff_id IS NOT NULL
    ORDER BY net_cash_cents DESC, su.name ASC
  `);

  const entries: LeaderboardEntry[] = (res.rows as Record<string, unknown>[]).map((r) => {
    const collectedCents = Number(r.collected_cents);
    const clawbackCents = Number(r.clawback_cents);
    const netCashCents = Number(r.net_cash_cents);
    const targetValue = r.target_value === null || r.target_value === undefined ? null : Number(r.target_value);
    const attainmentBps =
      r.attainment_bps === null || r.attainment_bps === undefined ? null : Number(r.attainment_bps);

    let expectedToDateCents: number | null = null;
    let pacingBps: number | null = null;
    let pacingStatus: LeaderboardEntry["pacingStatus"] = null;

    if (targetValue !== null && targetValue > 0) {
      expectedToDateCents = Math.round(targetValue * elapsedRatio);
      if (expectedToDateCents > 0) {
        pacingBps = Math.round((netCashCents * 10_000) / expectedToDateCents);
        pacingStatus = pacingBps >= 10_500 ? "ahead" : pacingBps >= 9_000 ? "on_track" : "behind";
      } else {
        pacingBps = netCashCents > 0 ? 10_000 : 0;
        pacingStatus = "on_track";
      }
    }

    return {
      staffId: String(r.staff_id),
      staffName: String(r.staff_name),
      role: String(r.role),
      collectedCents,
      clawbackCents,
      netCashCents,
      dealCount: Number(r.deal_count),
      targetValue,
      attainmentBps,
      expectedToDateCents,
      pacingBps,
      pacingStatus,
    };
  });

  return { periodStart, periodEnd, elapsedRatio, entries };
}
