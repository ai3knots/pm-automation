import "server-only";

import { type SQL, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import type { StaffDto } from "@/lib/domain";
import { type Actor, scopeOf } from "@/lib/rbac";

import { ensureActor } from "../access";
import { AppError } from "../errors";
import { getTeamIds } from "../org-chart";
import { parseComms, revenueAnalyticsQuery } from "../validation-comms";

export type RevenueKpis = {
  frontSaleCents: number;
  upsellCents: number;
  grossCollectedCents: number;
  refundCents: number;
  chargebackCents: number;
  expenseCents: number;
  processorFeeCents: number;
  deductionsCents: number;
  netCollectedCents: number;
  approvedCount: number;
  pendingCount: number;
  pendingCents: number;
  scheduledCount: number;
  scheduledCents: number;
};

export type RevenueSeriesPoint = {
  bucket: string;
  frontSaleCents: number;
  upsellCents: number;
  grossCents: number;
  deductionsCents: number;
  netCents: number;
};

export type RevenueRepRow = {
  staffId: string;
  staffName: string;
  frontSaleCents: number;
  upsellCents: number;
  totalCents: number;
  paymentCount: number;
};

export type RevenueBrandRow = {
  brandId: string;
  brandName: string;
  brandSlug: string;
  color: string | null;
  frontSaleCents: number;
  upsellCents: number;
  grossCents: number;
  deductionsCents: number;
  netCents: number;
  paymentCount: number;
};

export type RevenueModeRow = {
  paymentModeId: string;
  modeName: string;
  processorType: string;
  grossCents: number;
  feeCents: number;
  netCents: number;
  paymentCount: number;
};

export type RevenueAnalyticsDto = {
  kpis: RevenueKpis;
  series: RevenueSeriesPoint[];
  leaderboard: RevenueRepRow[];
  byBrand: RevenueBrandRow[];
  byMode: RevenueModeRow[];
};

const GRANULARITY_LITERAL = {
  day: sql.raw("'day'"),
  week: sql.raw("'week'"),
  month: sql.raw("'month'"),
} as const;

function uuidArraySql(ids: string[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

/**
 * Single-query Postgres revenue analytics using FILTER (WHERE ...) CTEs over
 * payments, payment_splits, deals, brands, and payment_modes.
 */
export async function getRevenueAnalytics(
  db: Db,
  actorOrDto: Actor | StaffDto,
  rawQuery: Record<string, unknown> = {},
): Promise<RevenueAnalyticsDto> {
  const actor = await ensureActor(db, actorOrDto);
  const scope = scopeOf(actor, "projects.financials.read");
  if (!scope) {
    throw new AppError(403, "Your role does not have access to financial analytics");
  }

  const query = parseComms(revenueAnalyticsQuery, rawQuery);
  const granSql = GRANULARITY_LITERAL[query.granularity];

  let teamIds: string[] = [];
  if (scope === "downline") {
    teamIds = await getTeamIds(db, actor.id);
    if (teamIds.length === 0) {
      return {
        kpis: {
          frontSaleCents: 0,
          upsellCents: 0,
          grossCollectedCents: 0,
          refundCents: 0,
          chargebackCents: 0,
          expenseCents: 0,
          processorFeeCents: 0,
          deductionsCents: 0,
          netCollectedCents: 0,
          approvedCount: 0,
          pendingCount: 0,
          pendingCents: 0,
          scheduledCount: 0,
          scheduledCents: 0,
        },
        series: [],
        leaderboard: [],
        byBrand: [],
        byMode: [],
      };
    }
  }

  const scopeFilter: SQL =
    scope === "all"
      ? sql`true`
      : scope === "downline"
        ? (() => {
            const list = uuidArraySql(teamIds);
            return sql`(
              d.primary_seller_id IN (${list})
              OR EXISTS (SELECT 1 FROM payment_splits ps WHERE ps.payment_id = p.id AND ps.staff_id IN (${list}))
              OR EXISTS (
                SELECT 1 FROM projects pr
                WHERE pr.id = p.project_id
                  AND (pr.pm_id IN (${list}) OR pr.am_id IN (${list}))
              )
            )`;
          })()
        : sql`(
            d.primary_seller_id = ${actor.id}::uuid
            OR EXISTS (SELECT 1 FROM payment_splits ps WHERE ps.payment_id = p.id AND ps.staff_id = ${actor.id}::uuid)
            OR EXISTS (
              SELECT 1 FROM projects pr
              WHERE pr.id = p.project_id
                AND (pr.pm_id = ${actor.id}::uuid OR pr.am_id = ${actor.id}::uuid)
            )
          )`;

  const splitScopeFilter: SQL =
    scope === "all"
      ? sql`true`
      : scope === "downline"
        ? sql`ps.staff_id IN (${uuidArraySql(teamIds)})`
        : sql`ps.staff_id = ${actor.id}::uuid`;

  const dateFromFilter = query.from ? sql`AND p.occurred_at >= ${query.from}::date` : sql``;
  const dateToFilter = query.to
    ? sql`AND p.occurred_at < (${query.to}::date + interval '1 day')`
    : sql``;
  const brandFilter = query.brandId ? sql`AND d.brand_id = ${query.brandId}::uuid` : sql``;
  const modeFilter = query.paymentModeId ? sql`AND p.payment_mode_id = ${query.paymentModeId}::uuid` : sql``;
  const kindFilter = query.kind ? sql`AND p.kind = ${query.kind}` : sql``;

  const result = await db.execute<{
    kpis: RevenueKpis;
    series: RevenueSeriesPoint[];
    leaderboard: RevenueRepRow[];
    byBrand: RevenueBrandRow[];
    byMode: RevenueModeRow[];
  }>(sql`
    WITH filtered AS (
      SELECT
        p.id,
        p.deal_id,
        p.kind,
        p.amount_cents,
        p.processor_fee_cents,
        p.payment_mode_id,
        p.occurred_at,
        p.approval_status,
        d.brand_id
      FROM payments p
      JOIN deals d ON d.id = p.deal_id
      WHERE ${scopeFilter}
        ${dateFromFilter}
        ${dateToFilter}
        ${brandFilter}
        ${modeFilter}
        ${kindFilter}
    ),
    approved AS (
      SELECT * FROM filtered WHERE approval_status = 'approved'
    ),
    kpi_cte AS (
      SELECT
        COALESCE(SUM(amount_cents) FILTER (WHERE kind = 'front_sale'), 0)::bigint AS front_sale_cents,
        COALESCE(SUM(amount_cents) FILTER (WHERE kind = 'upsell'), 0)::bigint AS upsell_cents,
        COALESCE(SUM(amount_cents) FILTER (WHERE kind IN ('front_sale', 'upsell')), 0)::bigint AS gross_collected_cents,
        COALESCE(SUM(amount_cents) FILTER (WHERE kind = 'refund'), 0)::bigint AS refund_cents,
        COALESCE(SUM(amount_cents) FILTER (WHERE kind = 'chargeback'), 0)::bigint AS chargeback_cents,
        COALESCE(SUM(amount_cents) FILTER (WHERE kind = 'expense'), 0)::bigint AS expense_cents,
        COALESCE(SUM(processor_fee_cents) FILTER (WHERE kind IN ('front_sale', 'upsell')), 0)::bigint AS processor_fee_cents,
        COUNT(*) FILTER (WHERE kind IN ('front_sale', 'upsell'))::int AS approved_count
      FROM approved
    ),
    pending_cte AS (
      SELECT
        COUNT(*) FILTER (WHERE approval_status = 'pending' AND kind IN ('front_sale', 'upsell'))::int AS pending_count,
        COALESCE(SUM(amount_cents) FILTER (WHERE approval_status = 'pending' AND kind IN ('front_sale', 'upsell')), 0)::bigint AS pending_cents,
        COUNT(*) FILTER (WHERE approval_status <> 'rejected' AND kind = 'installment_scheduled')::int AS scheduled_count,
        COALESCE(SUM(amount_cents) FILTER (WHERE approval_status <> 'rejected' AND kind = 'installment_scheduled'), 0)::bigint AS scheduled_cents
      FROM filtered
    ),
    series_cte AS (
      SELECT
        to_char(date_trunc(${granSql}, occurred_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS bucket,
        COALESCE(SUM(amount_cents) FILTER (WHERE kind = 'front_sale'), 0)::bigint AS front_sale_cents,
        COALESCE(SUM(amount_cents) FILTER (WHERE kind = 'upsell'), 0)::bigint AS upsell_cents,
        COALESCE(SUM(amount_cents) FILTER (WHERE kind IN ('front_sale', 'upsell')), 0)::bigint AS gross_cents,
        (
          COALESCE(SUM(amount_cents) FILTER (WHERE kind IN ('refund', 'chargeback', 'expense')), 0)
          + COALESCE(SUM(processor_fee_cents) FILTER (WHERE kind IN ('front_sale', 'upsell')), 0)
        )::bigint AS deductions_cents
      FROM approved
      GROUP BY 1
      ORDER BY 1 ASC
    ),
    leaderboard_cte AS (
      SELECT
        su.id AS staff_id,
        su.name AS staff_name,
        COALESCE(SUM(ps.amount_cents) FILTER (WHERE a.kind = 'front_sale'), 0)::bigint AS front_sale_cents,
        COALESCE(SUM(ps.amount_cents) FILTER (WHERE a.kind = 'upsell'), 0)::bigint AS upsell_cents,
        COALESCE(SUM(ps.amount_cents), 0)::bigint AS total_cents,
        COUNT(DISTINCT a.id)::int AS payment_count
      FROM approved a
      JOIN payment_splits ps ON ps.payment_id = a.id
      JOIN staff_users su ON su.id = ps.staff_id
      WHERE a.kind IN ('front_sale', 'upsell')
        AND ${splitScopeFilter}
      GROUP BY su.id, su.name
      ORDER BY total_cents DESC, su.name ASC
    ),
    brand_cte AS (
      SELECT
        b.id AS brand_id,
        b.name AS brand_name,
        b.slug AS brand_slug,
        b.color AS color,
        COALESCE(SUM(a.amount_cents) FILTER (WHERE a.kind = 'front_sale'), 0)::bigint AS front_sale_cents,
        COALESCE(SUM(a.amount_cents) FILTER (WHERE a.kind = 'upsell'), 0)::bigint AS upsell_cents,
        COALESCE(SUM(a.amount_cents) FILTER (WHERE a.kind IN ('front_sale', 'upsell')), 0)::bigint AS gross_cents,
        (
          COALESCE(SUM(a.amount_cents) FILTER (WHERE a.kind IN ('refund', 'chargeback', 'expense')), 0)
          + COALESCE(SUM(a.processor_fee_cents) FILTER (WHERE a.kind IN ('front_sale', 'upsell')), 0)
        )::bigint AS deductions_cents,
        COUNT(*) FILTER (WHERE a.kind IN ('front_sale', 'upsell'))::int AS payment_count
      FROM approved a
      JOIN brands b ON b.id = a.brand_id
      GROUP BY b.id, b.name, b.slug, b.color
      ORDER BY gross_cents DESC, b.name ASC
    ),
    mode_cte AS (
      SELECT
        pm.id AS payment_mode_id,
        pm.name AS mode_name,
        pm.processor_type::text AS processor_type,
        COALESCE(SUM(a.amount_cents) FILTER (WHERE a.kind IN ('front_sale', 'upsell')), 0)::bigint AS gross_cents,
        COALESCE(SUM(a.processor_fee_cents) FILTER (WHERE a.kind IN ('front_sale', 'upsell')), 0)::bigint AS fee_cents,
        COUNT(*) FILTER (WHERE a.kind IN ('front_sale', 'upsell'))::int AS payment_count
      FROM approved a
      JOIN payment_modes pm ON pm.id = a.payment_mode_id
      WHERE a.kind IN ('front_sale', 'upsell')
      GROUP BY pm.id, pm.name, pm.processor_type
      ORDER BY gross_cents DESC, pm.name ASC
    )
    SELECT
      jsonb_build_object(
        'frontSaleCents', k.front_sale_cents::int,
        'upsellCents', k.upsell_cents::int,
        'grossCollectedCents', k.gross_collected_cents::int,
        'refundCents', k.refund_cents::int,
        'chargebackCents', k.chargeback_cents::int,
        'expenseCents', k.expense_cents::int,
        'processorFeeCents', k.processor_fee_cents::int,
        'deductionsCents', (k.refund_cents + k.chargeback_cents + k.expense_cents + k.processor_fee_cents)::int,
        'netCollectedCents', (k.gross_collected_cents - (k.refund_cents + k.chargeback_cents + k.expense_cents + k.processor_fee_cents))::int,
        'approvedCount', k.approved_count,
        'pendingCount', p.pending_count,
        'pendingCents', p.pending_cents::int,
        'scheduledCount', p.scheduled_count,
        'scheduledCents', p.scheduled_cents::int
      ) AS kpis,
      COALESCE(
        (SELECT jsonb_agg(jsonb_build_object(
          'bucket', s.bucket,
          'frontSaleCents', s.front_sale_cents::int,
          'upsellCents', s.upsell_cents::int,
          'grossCents', s.gross_cents::int,
          'deductionsCents', s.deductions_cents::int,
          'netCents', (s.gross_cents - s.deductions_cents)::int
        ) ORDER BY s.bucket) FROM series_cte s),
        '[]'::jsonb
      ) AS series,
      COALESCE(
        (SELECT jsonb_agg(jsonb_build_object(
          'staffId', l.staff_id,
          'staffName', l.staff_name,
          'frontSaleCents', l.front_sale_cents::int,
          'upsellCents', l.upsell_cents::int,
          'totalCents', l.total_cents::int,
          'paymentCount', l.payment_count
        )) FROM leaderboard_cte l),
        '[]'::jsonb
      ) AS leaderboard,
      COALESCE(
        (SELECT jsonb_agg(jsonb_build_object(
          'brandId', b.brand_id,
          'brandName', b.brand_name,
          'brandSlug', b.brand_slug,
          'color', b.color,
          'frontSaleCents', b.front_sale_cents::int,
          'upsellCents', b.upsell_cents::int,
          'grossCents', b.gross_cents::int,
          'deductionsCents', b.deductions_cents::int,
          'netCents', (b.gross_cents - b.deductions_cents)::int,
          'paymentCount', b.payment_count
        )) FROM brand_cte b),
        '[]'::jsonb
      ) AS "byBrand",
      COALESCE(
        (SELECT jsonb_agg(jsonb_build_object(
          'paymentModeId', m.payment_mode_id,
          'modeName', m.mode_name,
          'processorType', m.processor_type,
          'grossCents', m.gross_cents::int,
          'feeCents', m.fee_cents::int,
          'netCents', (m.gross_cents - m.fee_cents)::int,
          'paymentCount', m.payment_count
        )) FROM mode_cte m),
        '[]'::jsonb
      ) AS "byMode"
    FROM kpi_cte k, pending_cte p
  `);

  const row = result.rows[0];
  return {
    kpis: row.kpis,
    series: row.series,
    leaderboard: row.leaderboard,
    byBrand: row.byBrand,
    byMode: row.byMode,
  };
}
