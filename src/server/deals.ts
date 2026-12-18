import { randomBytes } from "node:crypto";

import { and, asc, desc, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  brands,
  clients,
  type CommercialChange,
  dealEvents,
  dealItems,
  deals,
  leadEvents,
  projects,
  staffUsers,
} from "../db/schema";
import { type DealBalanceDto } from "../lib/billing";
import { PLAN_CATALOG } from "../lib/catalog";
import type { StaffDto } from "../lib/domain";
import { type Actor, can, scopeOf } from "../lib/rbac";
import { ensureActor, visibleLeadsWhere, visibleProjectsWhere } from "./access";
import { AppError } from "./errors";
import { pitchBlocks } from "./health";
import { getTeamIds } from "./org-chart";
import { attachUpsellAddendum, parseUpsellAddendum } from "./upsell-addendum";
import { parse, parseId } from "./validation";
import { dealAmend, dealCreate } from "./validation-commercial";

const sellers = alias(staffUsers, "deal_sellers");
const pms = alias(staffUsers, "deal_pms");
const ams = alias(staffUsers, "deal_ams");

function nextDealNumber(): string {
  const year = new Date().getUTCFullYear();
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `DL-${year}-${suffix}`;
}

async function visibleDealsWhere(db: Db, actor: Actor): Promise<SQL | undefined> {
  const scope = scopeOf(actor, "projects.financials.read");
  if (!scope) return sql`false`;
  if (scope === "all") return undefined;

  if (scope === "downline") {
    const teamIds = await getTeamIds(db, actor.id);
    if (teamIds.length === 0) return sql`false`;
    const projVis = await visibleProjectsWhere(db, actor, "projects.financials.read");
    const leadVis = await visibleLeadsWhere(db, actor, "leads.read");
    return or(
      inArray(deals.primarySellerId, teamIds),
      inArray(deals.closedById, teamIds),
      projVis ? sql`exists (select 1 from ${projects} where ${projects.id} = ${deals.projectId} and ${projVis})` : undefined,
      leadVis ? sql`exists (select 1 from ${clients} where ${clients.id} = ${deals.clientId} and ${leadVis})` : undefined,
    )!;
  }

  if (scope === "assigned") {
    const projVis = await visibleProjectsWhere(db, actor, "projects.financials.read");
    return or(
      eq(deals.primarySellerId, actor.id),
      eq(deals.closedById, actor.id),
      eq(deals.assignedPmId, actor.id),
      eq(deals.assignedAmId, actor.id),
      projVis ? sql`exists (select 1 from ${projects} where ${projects.id} = ${deals.projectId} and ${projVis})` : undefined,
    )!;
  }

  return or(eq(deals.primarySellerId, actor.id), eq(deals.closedById, actor.id))!;
}

export type DealBalanceViewRow = DealBalanceDto & {
  dealId: string;
};

async function fetchBalanceRow(db: Db, dealId: string): Promise<DealBalanceDto> {
  const res = await db.execute(sql`
    SELECT
      gross_amount_cents,
      approved_collected_cents,
      approved_reversed_cents,
      approved_paid_cents,
      approved_expenses_cents,
      pending_net_cents,
      remaining_cents,
      owed_cents,
      overpaid_cents,
      billing_status
    FROM deal_balances_v
    WHERE deal_id = ${dealId}::uuid
  `);
  const r = res.rows[0] as Record<string, unknown> | undefined;
  if (!r) {
    return {
      grossAmountCents: 0,
      approvedCollectedCents: 0,
      approvedReversedCents: 0,
      approvedPaidCents: 0,
      approvedExpensesCents: 0,
      pendingNetCents: 0,
      remainingCents: 0,
      owedCents: 0,
      overpaidCents: 0,
      balanceState: "paid",
    };
  }
  return {
    grossAmountCents: Number(r.gross_amount_cents),
    approvedCollectedCents: Number(r.approved_collected_cents),
    approvedReversedCents: Number(r.approved_reversed_cents),
    approvedPaidCents: Number(r.approved_paid_cents),
    approvedExpensesCents: Number(r.approved_expenses_cents),
    pendingNetCents: Number(r.pending_net_cents),
    remainingCents: Number(r.remaining_cents),
    owedCents: Number(r.owed_cents),
    overpaidCents: Number(r.overpaid_cents),
    balanceState: String(r.billing_status) as DealBalanceDto["balanceState"],
  };
}

function buildItems(
  rawItems: {
    planCode?: keyof typeof PLAN_CATALOG | null;
    name?: string;
    category?: (typeof PLAN_CATALOG)[keyof typeof PLAN_CATALOG]["category"];
    unitPriceCents: number;
    quantity: number;
    inclusions?: string[];
    startsOn?: string | null;
    complimentaryOfIndex?: number;
  }[],
) {
  let subtotalCents = 0;
  const resolved = rawItems.map((item, idx) => {
    const catalog = item.planCode ? PLAN_CATALOG[item.planCode] : null;
    const name = item.name?.trim() || catalog?.name;
    if (!name) {
      throw new AppError(400, `Line item #${idx + 1} requires a name or catalog planCode`);
    }
    const category = item.category ?? catalog?.category ?? "other";
    const isComplimentary = item.complimentaryOfIndex !== undefined;
    const unitPriceCents = isComplimentary ? 0 : item.unitPriceCents;
    const lineTotalCents = unitPriceCents * item.quantity;
    subtotalCents += lineTotalCents;

    return {
      planCode: item.planCode ?? null,
      name,
      category,
      unitPriceCents,
      quantity: item.quantity,
      lineTotalCents,
      inclusions: item.inclusions ?? (catalog ? [...catalog.inclusions] : []),
      startsOn: item.startsOn ?? null,
      complimentaryOfIndex: item.complimentaryOfIndex,
    };
  });
  return { subtotalCents, resolved };
}

export async function createDeal(db: Db, actorOrDto: Actor | StaffDto, input: unknown) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read") && !can(actor, "leads.write")) {
    throw new AppError(403, "Your role cannot create commercial deals");
  }
  const values = parse(dealCreate, input);

  return db.transaction(async (tx) => {
    const [client] = await tx
      .select()
      .from(clients)
      .where(eq(clients.id, values.clientId))
      .for("update");
    if (!client) throw new AppError(404, "Client not found");

    const [brand] = await tx.select().from(brands).where(eq(brands.id, values.brandId));
    if (!brand) throw new AppError(404, "Brand not found");

    if (values.kind === "upsell") {
      if (!values.projectId) {
        throw new AppError(400, "Upsell deals require a projectId");
      }
      const blocks = await pitchBlocks(tx, values.clientId);
      if (blocks.length > 0 && !values.pitchBlockOverrideReason) {
        throw new AppError(
          409,
          "Do not offer this client extra services while their relationship needs attention. To record an upsell anyway, provide a pitchBlockOverrideReason.",
        );
      }
    }

    const { subtotalCents, resolved } = buildItems(values.items);
    const discountCents = values.discountCents ?? 0;
    const grossAmountCents = subtotalCents - discountCents;
    if (grossAmountCents < 0) {
      throw new AppError(400, "Discount cannot exceed deal subtotal");
    }

    const sellerId = values.primarySellerId ?? client.ownerId ?? actor.id;
    const handoffStatus = values.projectId ? "not_required" : "pending_pm";

    const [deal] = await tx
      .insert(deals)
      .values({
        dealNumber: nextDealNumber(),
        clientId: values.clientId,
        projectId: values.projectId ?? null,
        brandId: values.brandId,
        kind: values.kind,
        title: values.title,
        currency: values.currency,
        subtotalCents,
        discountCents,
        discountReason: values.discountReason ?? null,
        grossAmountCents,
        status: "closed_won",
        primarySellerId: sellerId,
        closedAt: values.closedAt ?? new Date(),
        closedById: actor.id,
        handoffStatus,
        assignedPmId: values.assignedPmId ?? null,
        assignedAmId: values.assignedAmId ?? null,
        onboardingDraft: values.onboardingDraft ?? null,
        pitchBlockOverrideReason: values.pitchBlockOverrideReason ?? null,
        notes: values.notes ?? null,
      })
      .returning();

    const insertedItemIds: string[] = [];
    for (const item of resolved) {
      const parentItemId =
        item.complimentaryOfIndex !== undefined
          ? insertedItemIds[item.complimentaryOfIndex] ?? null
          : null;
      const [inserted] = await tx
        .insert(dealItems)
        .values({
          dealId: deal.id,
          planCode: item.planCode,
          name: item.name,
          category: item.category,
          unitPriceCents: item.unitPriceCents,
          quantity: item.quantity,
          lineTotalCents: item.lineTotalCents,
          inclusions: item.inclusions,
          startsOn: item.startsOn,
          includedWithItemId: parentItemId,
        })
        .returning({ id: dealItems.id });
      insertedItemIds.push(inserted.id);
    }

    // Close open lead automatically when a closed_won deal is recorded.
    if (client.status === "open") {
      await tx
        .update(clients)
        .set({
          status: "closed",
          leadStage: "won",
          lostReason: null,
          closedAt: new Date(),
          closedById: actor.id,
        })
        .where(eq(clients.id, client.id));

      await tx.insert(leadEvents).values({
        clientId: client.id,
        actorId: actor.id,
        kind: "closed",
        summary: `Closed via deal ${deal.dealNumber}`,
        changes: [
          { field: "status", from: "open", to: "closed" },
          { field: "leadStage", from: client.leadStage, to: "won" },
        ],
      });
    }

    await tx.insert(dealEvents).values({
      dealId: deal.id,
      actorId: actor.id,
      kind: "created",
      summary: `Created ${deal.kind} deal ${deal.dealNumber} (${deal.title})`,
    });

    return getDeal(tx, actor, deal.id);
  });
}

export async function createUpsellDeal(
  db: Db,
  actorOrDto: Actor | StaffDto,
  projectId: string,
  input: Record<string, unknown>,
) {
  const actor = await ensureActor(db, actorOrDto);
  const pid = parseId(projectId);
  const vis = await visibleProjectsWhere(db, actor, "projects.write");
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, pid), vis));
  if (!project) throw new AppError(404, "Project not found");

  let brandId = typeof input.brandId === "string" ? input.brandId : project.brandId;
  if (!brandId) {
    const [defaultBrand] = await db
      .select({ id: brands.id })
      .from(brands)
      .where(eq(brands.isActive, true))
      .limit(1);
    if (!defaultBrand) throw new AppError(400, "Choose a brand for this upsell deal");
    brandId = defaultBrand.id;
  }

  // The handoff is checked before the deal is made, so a bad one leaves nothing behind.
  const { addendum, ...dealInput } = input;
  const handoff = addendum === undefined || addendum === null ? null : parseUpsellAddendum(addendum);
  const deal = await createDeal(db, actor, {
    ...dealInput,
    clientId: project.clientId,
    projectId: project.id,
    brandId,
    kind: "upsell",
  });
  if (handoff) await attachUpsellAddendum(db, actor, deal.id, handoff);
  return deal;
}

export async function amendDeal(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot amend deals");
  }
  const values = parse(dealAmend, input);
  const dealId = parseId(id);

  return db.transaction(async (tx) => {
    const vis = await visibleDealsWhere(tx, actor);
    const [current] = await tx
      .select()
      .from(deals)
      .where(and(eq(deals.id, dealId), vis))
      .for("update");
    if (!current) throw new AppError(404, "Deal not found");

    const changes: CommercialChange[] = [];
    const patch: Record<string, unknown> = {};

    if (values.title !== undefined && values.title !== current.title) {
      changes.push({ entity: "deal", entityId: dealId, field: "title", from: current.title, to: values.title });
      patch.title = values.title;
    }
    if (values.status !== undefined && values.status !== current.status) {
      changes.push({ entity: "deal", entityId: dealId, field: "status", from: current.status, to: values.status });
      patch.status = values.status;
    }
    if (values.notes !== undefined && values.notes !== current.notes) {
      patch.notes = values.notes;
    }
    if (values.assignedPmId !== undefined && values.assignedPmId !== current.assignedPmId) {
      changes.push({
        entity: "deal",
        entityId: dealId,
        field: "assignedPmId",
        from: current.assignedPmId,
        to: values.assignedPmId,
      });
      patch.assignedPmId = values.assignedPmId;
    }
    if (values.assignedAmId !== undefined && values.assignedAmId !== current.assignedAmId) {
      changes.push({
        entity: "deal",
        entityId: dealId,
        field: "assignedAmId",
        from: current.assignedAmId,
        to: values.assignedAmId,
      });
      patch.assignedAmId = values.assignedAmId;
    }
    if (values.onboardingDraft !== undefined) {
      patch.onboardingDraft = values.onboardingDraft;
    }

    let nextSubtotal = current.subtotalCents;
    if (values.items) {
      if (current.handoffStatus === "provisioned") {
        throw new AppError(409, "Cannot replace line items after a deal has been provisioned");
      }
      const { subtotalCents, resolved } = buildItems(values.items);
      nextSubtotal = subtotalCents;
      await tx.delete(dealItems).where(eq(dealItems.dealId, dealId));
      const insertedItemIds: string[] = [];
      for (const item of resolved) {
        const parentItemId =
          item.complimentaryOfIndex !== undefined
            ? insertedItemIds[item.complimentaryOfIndex] ?? null
            : null;
        const [inserted] = await tx
          .insert(dealItems)
          .values({
            dealId,
            planCode: item.planCode,
            name: item.name,
            category: item.category,
            unitPriceCents: item.unitPriceCents,
            quantity: item.quantity,
            lineTotalCents: item.lineTotalCents,
            inclusions: item.inclusions,
            startsOn: item.startsOn,
            includedWithItemId: parentItemId,
          })
          .returning({ id: dealItems.id });
        insertedItemIds.push(inserted.id);
      }
      if (nextSubtotal !== current.subtotalCents) {
        changes.push({
          entity: "deal",
          entityId: dealId,
          field: "subtotalCents",
          from: current.subtotalCents,
          to: nextSubtotal,
        });
        patch.subtotalCents = nextSubtotal;
      }
    }

    const nextDiscount = values.discountCents ?? current.discountCents;
    const nextGross = nextSubtotal - nextDiscount;
    if (nextGross < 0) throw new AppError(400, "Discount cannot exceed deal subtotal");
    if (nextDiscount !== current.discountCents) {
      changes.push({
        entity: "deal",
        entityId: dealId,
        field: "discountCents",
        from: current.discountCents,
        to: nextDiscount,
      });
      patch.discountCents = nextDiscount;
    }
    if (values.discountReason !== undefined) {
      patch.discountReason = values.discountReason;
    }
    if (nextGross !== current.grossAmountCents) {
      changes.push({
        entity: "deal",
        entityId: dealId,
        field: "grossAmountCents",
        from: current.grossAmountCents,
        to: nextGross,
      });
      patch.grossAmountCents = nextGross;
    }

    if (Object.keys(patch).length > 0) {
      await tx.update(deals).set(patch).where(eq(deals.id, dealId));
    }

    await tx.insert(dealEvents).values({
      dealId,
      actorId: actor.id,
      kind: "amended",
      summary: values.reason,
      changes: changes.length > 0 ? changes : null,
    });

    return getDeal(tx, actor, dealId);
  });
}

export async function getDeal(db: Db, actorOrDto: Actor | StaffDto, id: string) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot view deals");
  }
  const dealId = parseId(id);
  const vis = await visibleDealsWhere(db, actor);

  const [row] = await db
    .select({
      deal: deals,
      clientName: clients.name,
      clientEmail: clients.email,
      brandName: brands.name,
      sellerName: sellers.name,
      pmName: pms.name,
      amName: ams.name,
    })
    .from(deals)
    .innerJoin(clients, eq(deals.clientId, clients.id))
    .innerJoin(brands, eq(deals.brandId, brands.id))
    .innerJoin(sellers, eq(deals.primarySellerId, sellers.id))
    .leftJoin(pms, eq(deals.assignedPmId, pms.id))
    .leftJoin(ams, eq(deals.assignedAmId, ams.id))
    .where(and(eq(deals.id, dealId), vis));

  if (!row) throw new AppError(404, "Deal not found");

  const [items, events, balance] = await Promise.all([
    db.select().from(dealItems).where(eq(dealItems.dealId, dealId)).orderBy(asc(dealItems.createdAt)),
    db
      .select({ event: dealEvents, actorName: staffUsers.name })
      .from(dealEvents)
      .innerJoin(staffUsers, eq(dealEvents.actorId, staffUsers.id))
      .where(eq(dealEvents.dealId, dealId))
      .orderBy(desc(dealEvents.sequence)),
    fetchBalanceRow(db, dealId),
  ]);

  return {
    ...row.deal,
    closedAt: row.deal.closedAt.toISOString(),
    createdAt: row.deal.createdAt.toISOString(),
    updatedAt: row.deal.updatedAt.toISOString(),
    clientName: row.clientName,
    clientEmail: row.clientEmail,
    brandName: row.brandName,
    sellerName: row.sellerName,
    pmName: row.pmName,
    amName: row.amName,
    balance,
    items,
    events: events.map(({ event, actorName }) => ({
      id: event.id,
      sequence: event.sequence,
      kind: event.kind,
      summary: event.summary,
      changes: event.changes,
      actorId: event.actorId,
      actorName,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

export type ListDealsFilter = {
  brandId?: string;
  kind?: "front_sale" | "upsell" | "renewal";
  status?: "draft" | "closed_won" | "cancelled" | "void";
  handoffStatus?: "not_required" | "pending_pm" | "assigned" | "provisioned";
  clientId?: string;
  projectId?: string;
};

export async function listDeals(
  db: Db,
  actorOrDto: Actor | StaffDto,
  filters: ListDealsFilter = {},
) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot view deals");
  }
  const vis = await visibleDealsWhere(db, actor);
  const clauses: SQL[] = [];
  if (vis) clauses.push(vis);
  if (filters.brandId) clauses.push(eq(deals.brandId, parseId(filters.brandId)));
  if (filters.kind) clauses.push(eq(deals.kind, filters.kind));
  if (filters.status) clauses.push(eq(deals.status, filters.status));
  if (filters.handoffStatus) clauses.push(eq(deals.handoffStatus, filters.handoffStatus));
  if (filters.clientId) clauses.push(eq(deals.clientId, parseId(filters.clientId)));
  if (filters.projectId) clauses.push(eq(deals.projectId, parseId(filters.projectId)));

  const rows = await db
    .select({
      deal: deals,
      clientName: clients.name,
      brandName: brands.name,
      sellerName: sellers.name,
      approvedCollectedCents: sql<number>`coalesce((select v.approved_collected_cents from deal_balances_v v where v.deal_id = ${deals.id}), 0)`,
      approvedPaidCents: sql<number>`coalesce((select v.approved_paid_cents from deal_balances_v v where v.deal_id = ${deals.id}), 0)`,
      owedCents: sql<number>`coalesce((select v.owed_cents from deal_balances_v v where v.deal_id = ${deals.id}), 0)`,
      balanceState: sql<string>`coalesce((select v.billing_status from deal_balances_v v where v.deal_id = ${deals.id}), 'paid')`,
    })
    .from(deals)
    .innerJoin(clients, eq(deals.clientId, clients.id))
    .innerJoin(brands, eq(deals.brandId, brands.id))
    .innerJoin(sellers, eq(deals.primarySellerId, sellers.id))
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(desc(deals.closedAt));

  return rows.map((r) => ({
    ...r.deal,
    closedAt: r.deal.closedAt.toISOString(),
    createdAt: r.deal.createdAt.toISOString(),
    updatedAt: r.deal.updatedAt.toISOString(),
    clientName: r.clientName,
    brandName: r.brandName,
    sellerName: r.sellerName,
    approvedCollectedCents: Number(r.approvedCollectedCents),
    approvedPaidCents: Number(r.approvedPaidCents),
    owedCents: Number(r.owedCents),
    balanceState: r.balanceState as DealBalanceDto["balanceState"],
  }));
}
