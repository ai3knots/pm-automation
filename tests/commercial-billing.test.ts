import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  briefs,
  concerns,
  dealEvents,
  handoffs,
  payments,
  paymentSplits,
  projectPlans,
  projects,
  timelineEntries,
} from "../src/db/schema";
import { allocateSplitCents, computeDealBalance } from "../src/lib/billing";
import { createBrand, createPaymentMode } from "../src/server/brands";
import { createDeal, createUpsellDeal, getDeal } from "../src/server/deals";
import { escapeCsvCell } from "../src/server/exports";
import { claimLead, createLead, releaseLead } from "../src/server/leads";
import { decidePayment, recordPayment } from "../src/server/payments";
import { provisionProjectFromDeal } from "../src/server/provisioning";
import { createSalesTarget, getLeaderboard } from "../src/server/targets";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

describe("Phase 2 commercial billing & ledger", () => {
  it("allocateSplitCents uses BigInt Hamilton method with zero penny drift", () => {
    const s1 = allocateSplitCents(10_001, [
      { staffId: "a", shareBps: 3333 },
      { staffId: "b", shareBps: 3333 },
      { staffId: "c", shareBps: 3334 },
    ]);
    expect(s1.reduce((sum, x) => sum + x.amountCents, 0)).toBe(10_001);
    expect(s1.map((x) => x.amountCents)).toEqual([3333, 3333, 3335]);

    const s2 = allocateSplitCents(1, [
      { staffId: "a", shareBps: 5000 },
      { staffId: "b", shareBps: 5000 },
    ]);
    expect(s2.map((x) => x.amountCents)).toEqual([1, 0]);

    const bal = computeDealBalance(100_000, [
      { kind: "front_sale", approvalStatus: "approved", amountCents: 60_000 },
      { kind: "refund", approvalStatus: "approved", amountCents: 10_000 },
      { kind: "expense", approvalStatus: "approved", amountCents: 5_000 },
    ]);
    expect(bal.approvedPaidCents).toBe(50_000);
    expect(bal.approvedExpensesCents).toBe(5_000);
    expect(bal.owedCents).toBe(50_000);
    expect(bal.balanceState).toBe("owed");
  });

  it("escapes OWASP CSV formula-injection prefixes", () => {
    expect(escapeCsvCell("=CMD('calc')")).toBe(`"'=CMD('calc')"`);
    expect(escapeCsvCell("+1234")).toBe(`"'+1234"`);
    expect(escapeCsvCell("-100")).toBe(`"'-100"`);
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe(`"'@SUM(A1:A2)"`);
    expect(escapeCsvCell("\tfoo")).toBe(`"'\tfoo"`);
    expect(escapeCsvCell("Normal, Text")).toBe(`"Normal, Text"`);
  });

  it("enforces atomic claimLead 409 on race and releaseLead back to Open Pool", () =>
    rolledBack(async (db) => {
      const seller1 = await addStaff(db, "front_seller");
      const seller2 = await addStaff(db, "front_seller");
      const admin = await addStaff(db, "admin");

      const lead = await createLead(db, admin, {
        name: "Pool Lead",
        email: `${randomUUID()}@example.com`,
        ownerId: null,
      });
      expect(lead.ownerId).toBeNull();

      const claimed = await claimLead(db, seller1, lead.id);
      expect(claimed.ownerId).toBe(seller1.id);

      await expect(claimLead(db, seller2, lead.id)).rejects.toMatchObject({ status: 409 });

      const released = await releaseLead(db, seller1, lead.id, { reason: "Reassigning" });
      expect(released.ownerId).toBeNull();
      expect(released.poolEnteredAt).not.toBeNull();
    }));

  it("enforces Postgres immutability, split-sum triggers, and deal_balances_v math", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const seller1 = await addStaff(db, "front_seller");
      const seller2 = await addStaff(db, "front_seller");

      const brand = await createBrand(db, admin, {
        slug: `brand-${randomUUID().slice(0, 8)}`,
        name: "Test Brand",
      });
      const mode = await createPaymentMode(db, admin, {
        slug: `stripe-${randomUUID().slice(0, 8)}`,
        name: "Stripe",
        processorType: "card",
      });
      const lead = await createLead(db, admin, {
        name: "Deal Client",
        email: `${randomUUID()}@example.com`,
        ownerId: seller1.id,
      });

      const deal = await createDeal(db, admin, {
        clientId: lead.id,
        brandId: brand.id,
        kind: "front_sale",
        title: "Nationwide + Custom",
        items: [
          { planCode: "publishing_nationwide", unitPriceCents: 99_900, quantity: 1 },
          { name: "Custom PR Add-on", category: "pr", unitPriceCents: 10_100, quantity: 1 },
        ],
      });
      expect(deal.grossAmountCents).toBe(110_000);

      const p1 = await recordPayment(db, admin, {
        dealId: deal.id,
        kind: "front_sale",
        amountCents: 60_001,
        paymentModeId: mode.id,
        splits: [
          { staffId: seller1.id, roleAtSale: "front_seller", shareBps: 5000 },
          { staffId: seller2.id, roleAtSale: "closer", shareBps: 5000 },
        ],
      });
      expect(p1.splits.reduce((s, x) => s + x.amountCents, 0)).toBe(60_001);

      // Approve p1
      const approved = await decidePayment(db, admin, p1.id, { decision: "approved" });
      expect(approved.approvalStatus).toBe("approved");

      // One-way decision cannot be changed
      await expect(
        decidePayment(db, admin, p1.id, { decision: "rejected" }),
      ).rejects.toMatchObject({ status: 409 });

      // Postgres trigger blocks mutating financial fields on payments
      await db.execute(sql`SAVEPOINT sp_immut`);
      await expect(
        db.update(payments).set({ amountCents: 999 }).where(eq(payments.id, p1.id)),
      ).rejects.toThrow();
      await db.execute(sql`ROLLBACK TO SAVEPOINT sp_immut`);

      // Postgres deferred constraint trigger blocks mismatched split sums
      await db.execute(sql`SAVEPOINT sp_splits`);
      await expect(
        (async () => {
          await db
            .update(paymentSplits)
            .set({ amountCents: 1 })
            .where(eq(paymentSplits.paymentId, p1.id));
          await db.execute(sql`SET CONSTRAINTS payment_splits_sum_exact IMMEDIATE`);
        })(),
      ).rejects.toThrow();
      await db.execute(sql`ROLLBACK TO SAVEPOINT sp_splits`);

      // Record & approve refund + expense
      const refund = await recordPayment(db, admin, {
        dealId: deal.id,
        kind: "refund",
        amountCents: 10_000,
        paymentModeId: mode.id,
        reversesPaymentId: p1.id,
        splits: [
          { staffId: seller1.id, roleAtSale: "front_seller", shareBps: 5000 },
          { staffId: seller2.id, roleAtSale: "closer", shareBps: 5000 },
        ],
      });
      await decidePayment(db, admin, refund.id, { decision: "approved" });

      const expense = await recordPayment(db, admin, {
        dealId: deal.id,
        kind: "expense",
        amountCents: 5_000,
        paymentModeId: mode.id,
      });
      await decidePayment(db, admin, expense.id, { decision: "approved" });

      const refreshed = await getDeal(db, admin, deal.id);
      expect(refreshed.balance.approvedCollectedCents).toBe(60_001);
      expect(refreshed.balance.approvedReversedCents).toBe(10_000);
      expect(refreshed.balance.approvedPaidCents).toBe(50_001);
      expect(refreshed.balance.approvedExpensesCents).toBe(5_000);
      expect(refreshed.balance.owedCents).toBe(59_999);
    }));

  it("provisions project from deal, backfills payments.projectId, and enforces pitchBlocks upsell guard", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const pm = await addStaff(db, "pm");
      const brand = await createBrand(db, admin, {
        slug: `brand-${randomUUID().slice(0, 8)}`,
        name: "Provision Brand",
      });
      const mode = await createPaymentMode(db, admin, {
        slug: `wire-${randomUUID().slice(0, 8)}`,
        name: "Wire",
        processorType: "bank_transfer",
      });
      const lead = await createLead(db, admin, {
        name: "Provision Client",
        email: `${randomUUID()}@example.com`,
      });

      const deal = await createDeal(db, admin, {
        clientId: lead.id,
        brandId: brand.id,
        kind: "front_sale",
        title: "My Book Deal",
        items: [
          { planCode: "publishing_kickstarter", unitPriceCents: 69_900, quantity: 1 },
          { name: "Custom Audio", category: "audio", unitPriceCents: 20_000, quantity: 1 },
        ],
      });

      const payment = await recordPayment(db, admin, {
        dealId: deal.id,
        kind: "front_sale",
        amountCents: 89_900,
        paymentModeId: mode.id,
      });
      expect(payment.projectId).toBeNull();

      const prov = await provisionProjectFromDeal(db, admin, deal.id, {
        bookTitle: "The Great Novel",
        pmId: pm.id,
      });
      expect(prov.createdNewProject).toBe(true);
      expect(prov.plansCreated).toBe(2);

      const [proj] = await db.select().from(projects).where(eq(projects.id, prov.projectId));
      expect(proj.bookTitle).toBe("The Great Novel");

      const plans = await db
        .select()
        .from(projectPlans)
        .where(eq(projectPlans.projectId, prov.projectId));
      expect(plans).toHaveLength(2);
      expect(plans.some((p) => p.planCode === null)).toBe(true);

      const [handoff] = await db
        .select()
        .from(handoffs)
        .where(eq(handoffs.projectId, prov.projectId));
      expect(handoff.status).toBe("draft");

      const projBriefs = await db
        .select()
        .from(briefs)
        .where(eq(briefs.projectId, prov.projectId));
      // Briefs are tracked once front sales says which forms it sent, not assumed from the plan.
      expect(projBriefs).toEqual([]);

      const [backfilledPayment] = await db
        .select()
        .from(payments)
        .where(eq(payments.id, payment.id));
      expect(backfilledPayment.projectId).toBe(prov.projectId);

      const tl = await db
        .select()
        .from(timelineEntries)
        .where(eq(timelineEntries.projectId, prov.projectId));
      expect(tl.length).toBeGreaterThan(0);

      const ev = await db.select().from(dealEvents).where(eq(dealEvents.dealId, deal.id));
      expect(ev.some((e) => e.kind === "provisioned")).toBe(true);

      // Add major severity concern -> triggers pitchBlocks() on upsell
      await db.insert(concerns).values({
        projectId: prov.projectId,
        summary: "Client unhappy with delay",
        severity: "major",
        raisedById: admin.id,
      });

      await expect(
        createUpsellDeal(db, admin, prov.projectId, {
          title: "Blocked Upsell",
          items: [{ planCode: "marketing_starter", unitPriceCents: 149_900, quantity: 1 }],
        }),
      ).rejects.toMatchObject({ status: 409 });

      const upsell = await createUpsellDeal(db, admin, prov.projectId, {
        title: "Approved Override Upsell",
        pitchBlockOverrideReason: "Client requested marketing add-on directly",
        items: [{ planCode: "marketing_starter", unitPriceCents: 149_900, quantity: 1 }],
      });
      expect(upsell.kind).toBe("upsell");
    }));

  it("computes clawback-aware leaderboard with attainmentBps and pacing", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const seller = await addStaff(db, "front_seller");
      const brand = await createBrand(db, admin, {
        slug: `brand-${randomUUID().slice(0, 8)}`,
        name: "Target Brand",
      });
      const mode = await createPaymentMode(db, admin, {
        slug: `card-${randomUUID().slice(0, 8)}`,
        name: "Card",
        processorType: "card",
      });
      const lead = await createLead(db, admin, {
        name: "Target Client",
        email: `${randomUUID()}@example.com`,
        ownerId: seller.id,
      });

      await createSalesTarget(db, admin, {
        scope: "individual",
        staffId: seller.id,
        metric: "net_cash_collected",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        targetValue: 100_000,
      });

      const deal = await createDeal(db, admin, {
        clientId: lead.id,
        brandId: brand.id,
        kind: "front_sale",
        title: "Dec Deal",
        primarySellerId: seller.id,
        closedAt: "2026-12-05T12:00:00Z",
        items: [{ name: "Custom Pkg", category: "publishing", unitPriceCents: 100_000, quantity: 1 }],
      });

      const p1 = await recordPayment(db, admin, {
        dealId: deal.id,
        kind: "front_sale",
        amountCents: 80_000,
        paymentModeId: mode.id,
        occurredAt: "2026-12-05T12:00:00Z",
      });
      await decidePayment(db, admin, p1.id, { decision: "approved" });

      const cb = await recordPayment(db, admin, {
        dealId: deal.id,
        kind: "chargeback",
        amountCents: 30_000,
        paymentModeId: mode.id,
        reversesPaymentId: p1.id,
        occurredAt: "2026-12-10T12:00:00Z",
      });
      await decidePayment(db, admin, cb.id, { decision: "approved" });

      const lb = await getLeaderboard(db, admin, {
        team: "front_sales",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        now: new Date("2026-12-16T12:00:00Z"),
      });

      const row = lb.entries.find((e) => e.staffId === seller.id);
      expect(row).toBeDefined();
      expect(row!.collectedCents).toBe(80_000);
      expect(row!.clawbackCents).toBe(30_000);
      expect(row!.netCashCents).toBe(50_000);
      expect(row!.attainmentBps).toBe(5000);
    }));
});
