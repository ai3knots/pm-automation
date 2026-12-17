import { createHash } from "node:crypto";

import { and, desc, eq, inArray, lte, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  clients,
  dealEvents,
  deals,
  paymentDocuments,
  paymentModes,
  payments,
  paymentSplits,
  staffUsers,
} from "../db/schema";
import { allocateSplitCents } from "../lib/billing";
import type { StaffDto } from "../lib/domain";
import { type Actor, can, scopeOf } from "../lib/rbac";
import { ensureActor } from "./access";
import { storeFile } from "./attachment-store";
import { AppError } from "./errors";
import { getTeamIds } from "./org-chart";
import { parse, parseId } from "./validation";
import { PAYMENT_DOC_TYPES, paymentDecide, paymentRecord } from "./validation-commercial";

const recorders = alias(staffUsers, "payment_recorders");
const deciders = alias(staffUsers, "payment_deciders");

const CASH_OR_REVERSAL_KINDS = new Set(["front_sale", "upsell", "refund", "chargeback"]);

async function visiblePaymentsWhere(db: Db, actor: Actor): Promise<SQL | undefined> {
  const scope = scopeOf(actor, "projects.financials.read");
  if (!scope) return sql`false`;
  if (scope === "all") return undefined;

  if (scope === "downline") {
    const teamIds = await getTeamIds(db, actor.id);
    if (teamIds.length === 0) return sql`false`;
    const teamSql = sql.join(
      teamIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    return or(
      inArray(payments.recordedById, teamIds),
      sql`exists (select 1 from ${deals} d where d.id = ${payments.dealId} and d.primary_seller_id in (${teamSql}))`,
      sql`exists (select 1 from ${paymentSplits} ps where ps.payment_id = ${payments.id} and ps.staff_id in (${teamSql}))`,
    )!;
  }

  return or(
    eq(payments.recordedById, actor.id),
    sql`exists (select 1 from ${deals} d where d.id = ${payments.dealId} and (d.primary_seller_id = ${actor.id} or d.assigned_pm_id = ${actor.id} or d.assigned_am_id = ${actor.id}))`,
    sql`exists (select 1 from ${paymentSplits} ps where ps.payment_id = ${payments.id} and ps.staff_id = ${actor.id})`,
  )!;
}

export async function recordPayment(db: Db, actorOrDto: Actor | StaffDto, input: unknown) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read") && !can(actor, "leads.write")) {
    throw new AppError(403, "Your role cannot record payments");
  }
  const values = parse(paymentRecord, input);

  return db.transaction(async (tx) => {
    if (values.idempotencyKey) {
      const [existing] = await tx
        .select()
        .from(payments)
        .where(eq(payments.idempotencyKey, values.idempotencyKey));
      if (existing) {
        return getPayment(tx, actor, existing.id);
      }
    }

    const [deal] = await tx
      .select()
      .from(deals)
      .where(eq(deals.id, values.dealId))
      .for("update");
    if (!deal) throw new AppError(404, "Deal not found");

    if (values.kind === "installment_scheduled" && !values.dueDate) {
      throw new AppError(400, "Scheduled installments require a dueDate");
    }
    if (values.kind !== "installment_scheduled") {
      if (values.dueDate) {
        throw new AppError(400, "Only scheduled installments may set dueDate");
      }
      if (!values.paymentModeId) {
        throw new AppError(400, "Choose a payment mode");
      }
      const [mode] = await tx
        .select()
        .from(paymentModes)
        .where(eq(paymentModes.id, values.paymentModeId));
      if (!mode) throw new AppError(404, "Payment mode not found");
    }

    if (values.reversesPaymentId) {
      if (values.kind !== "refund" && values.kind !== "chargeback") {
        throw new AppError(400, "Only refund or chargeback payments may reference reversesPaymentId");
      }
      const [orig] = await tx
        .select({ id: payments.id, dealId: payments.dealId })
        .from(payments)
        .where(eq(payments.id, values.reversesPaymentId));
      if (!orig || orig.dealId !== deal.id) {
        throw new AppError(400, "Reversed payment not found on this deal");
      }
    }

    if (values.fulfillsPaymentId) {
      const [sched] = await tx
        .select({ id: payments.id, dealId: payments.dealId, kind: payments.kind })
        .from(payments)
        .where(eq(payments.id, values.fulfillsPaymentId));
      if (!sched || sched.dealId !== deal.id || sched.kind !== "installment_scheduled") {
        throw new AppError(400, "Scheduled installment not found on this deal");
      }
    }

    const [payment] = await tx
      .insert(payments)
      .values({
        dealId: deal.id,
        clientId: deal.clientId,
        projectId: deal.projectId,
        kind: values.kind,
        amountCents: values.amountCents,
        processorFeeCents: values.processorFeeCents,
        currency: values.currency,
        paymentModeId: values.paymentModeId ?? null,
        externalRef: values.externalRef ?? null,
        occurredAt: values.occurredAt ?? new Date(),
        dueDate: values.dueDate ?? null,
        fulfillsPaymentId: values.fulfillsPaymentId ?? null,
        reversesPaymentId: values.reversesPaymentId ?? null,
        notes: values.notes ?? null,
        recordedById: actor.id,
        idempotencyKey: values.idempotencyKey ?? null,
      })
      .returning();

    if (CASH_OR_REVERSAL_KINDS.has(values.kind)) {
      const rawSplits =
        values.splits && values.splits.length > 0
          ? values.splits
          : [
              {
                staffId: deal.primarySellerId,
                roleAtSale: (deal.kind === "upsell" ? "upseller" : "front_seller") as
                  | "upseller"
                  | "front_seller",
                shareBps: 10_000,
              },
            ];

      let allocated;
      try {
        allocated = allocateSplitCents(values.amountCents, rawSplits);
      } catch (err) {
        throw new AppError(400, (err as Error).message);
      }

      await tx.insert(paymentSplits).values(
        allocated.map((s) => ({
          paymentId: payment.id,
          staffId: s.staffId,
          roleAtSale: s.roleAtSale,
          shareBps: s.shareBps,
          amountCents: s.amountCents,
        })),
      );
    }

    await tx.insert(dealEvents).values({
      dealId: deal.id,
      actorId: actor.id,
      kind: "payment_recorded",
      summary: `Recorded ${values.kind} payment of ${values.amountCents} ${values.currency} cents (pending approval)`,
      changes: [
        {
          entity: "payment",
          entityId: payment.id,
          field: "amountCents",
          from: null,
          to: values.amountCents,
        },
      ],
    });

    return getPayment(tx, actor, payment.id);
  });
}

export async function decidePayment(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
) {
  const actor = await ensureActor(db, actorOrDto);
  const finScope = scopeOf(actor, "projects.financials.read");
  const revScope = scopeOf(actor, "projects.review");
  const canDecide =
    actor.traits.isSystemAdmin ||
    finScope === "all" ||
    finScope === "downline" ||
    revScope === "all";
  if (!canDecide) {
    throw new AppError(403, "Only finance admins or managers can approve or reject payments");
  }

  const values = parse(paymentDecide, input);
  const paymentId = parseId(id);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(payments)
      .where(eq(payments.id, paymentId))
      .for("update");
    if (!current) throw new AppError(404, "Payment not found");

    if (current.approvalStatus !== "pending") {
      throw new AppError(
        409,
        `Payment is already ${current.approvalStatus} and cannot be changed`,
      );
    }

    const [updated] = await tx
      .update(payments)
      .set({
        approvalStatus: values.decision,
        decidedById: actor.id,
        decidedAt: new Date(),
        decisionNote: values.decisionNote ?? null,
      })
      .where(eq(payments.id, paymentId))
      .returning();

    await tx.insert(dealEvents).values({
      dealId: current.dealId,
      actorId: actor.id,
      kind: "payment_decided",
      summary: `Payment ${values.decision}${values.decisionNote ? `: ${values.decisionNote}` : ""}`,
      changes: [
        {
          entity: "payment",
          entityId: current.id,
          field: "approvalStatus",
          from: "pending",
          to: values.decision,
        },
      ],
    });

    return getPayment(tx, actor, updated.id);
  });
}

export async function uploadPaymentDocument(
  db: Db,
  actorOrDto: Actor | StaffDto,
  paymentId: string,
  file: { name: string; contentType: string; bytes: Uint8Array },
  docTypeInput: unknown,
  documentNumber?: string | null,
) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot upload payment documents");
  }
  const pid = parseId(paymentId);
  const docType = PAYMENT_DOC_TYPES.includes(docTypeInput as (typeof PAYMENT_DOC_TYPES)[number])
    ? (docTypeInput as (typeof PAYMENT_DOC_TYPES)[number])
    : "other";

  if (!file.bytes || file.bytes.byteLength === 0) {
    throw new AppError(400, "Uploaded file is empty");
  }

  const [payment] = await db
    .select({ id: payments.id, dealId: payments.dealId })
    .from(payments)
    .where(eq(payments.id, pid));
  if (!payment) throw new AppError(404, "Payment not found");

  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const storageName = await storeFile(file.bytes);

  const [doc] = await db
    .insert(paymentDocuments)
    .values({
      dealId: payment.dealId,
      paymentId: payment.id,
      docType,
      documentNumber: documentNumber?.trim() || null,
      name: file.name || "document",
      contentType: file.contentType || "application/octet-stream",
      sizeBytes: file.bytes.byteLength,
      sha256,
      storageName,
      uploadedById: actor.id,
    })
    .returning();

  return {
    ...doc,
    createdAt: doc.createdAt.toISOString(),
    removedAt: doc.removedAt?.toISOString() ?? null,
  };
}

export async function getPayment(db: Db, actorOrDto: Actor | StaffDto, id: string) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot view payments");
  }
  const pid = parseId(id);
  const vis = await visiblePaymentsWhere(db, actor);

  const [row] = await db
    .select({
      payment: payments,
      dealNumber: deals.dealNumber,
      dealTitle: deals.title,
      clientName: clients.name,
      modeName: paymentModes.name,
      recorderName: recorders.name,
      deciderName: deciders.name,
    })
    .from(payments)
    .innerJoin(deals, eq(payments.dealId, deals.id))
    .innerJoin(clients, eq(payments.clientId, clients.id))
    .leftJoin(paymentModes, eq(payments.paymentModeId, paymentModes.id))
    .innerJoin(recorders, eq(payments.recordedById, recorders.id))
    .leftJoin(deciders, eq(payments.decidedById, deciders.id))
    .where(and(eq(payments.id, pid), vis));

  if (!row) throw new AppError(404, "Payment not found");

  const [splits, docs] = await Promise.all([
    db
      .select({
        split: paymentSplits,
        staffName: staffUsers.name,
      })
      .from(paymentSplits)
      .innerJoin(staffUsers, eq(paymentSplits.staffId, staffUsers.id))
      .where(eq(paymentSplits.paymentId, pid)),
    db
      .select()
      .from(paymentDocuments)
      .where(eq(paymentDocuments.paymentId, pid)),
  ]);

  return {
    ...row.payment,
    occurredAt: row.payment.occurredAt.toISOString(),
    decidedAt: row.payment.decidedAt?.toISOString() ?? null,
    createdAt: row.payment.createdAt.toISOString(),
    dealNumber: row.dealNumber,
    dealTitle: row.dealTitle,
    clientName: row.clientName,
    modeName: row.modeName,
    recorderName: row.recorderName,
    deciderName: row.deciderName,
    splits: splits.map((s) => ({
      ...s.split,
      staffName: s.staffName,
      createdAt: s.split.createdAt.toISOString(),
    })),
    documents: docs.map((d) => ({
      ...d,
      createdAt: d.createdAt.toISOString(),
      removedAt: d.removedAt?.toISOString() ?? null,
    })),
  };
}

export type ListPaymentsFilter = {
  dealId?: string;
  clientId?: string;
  approvalStatus?: "pending" | "approved" | "rejected";
  kind?: "front_sale" | "upsell" | "installment_scheduled" | "refund" | "chargeback" | "expense";
};

export async function listPayments(
  db: Db,
  actorOrDto: Actor | StaffDto,
  filters: ListPaymentsFilter = {},
) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot view payments");
  }
  const vis = await visiblePaymentsWhere(db, actor);
  const clauses: SQL[] = [];
  if (vis) clauses.push(vis);
  if (filters.dealId) clauses.push(eq(payments.dealId, parseId(filters.dealId)));
  if (filters.clientId) clauses.push(eq(payments.clientId, parseId(filters.clientId)));
  if (filters.approvalStatus) clauses.push(eq(payments.approvalStatus, filters.approvalStatus));
  if (filters.kind) clauses.push(eq(payments.kind, filters.kind));

  const rows = await db
    .select({
      payment: payments,
      dealNumber: deals.dealNumber,
      dealTitle: deals.title,
      clientName: clients.name,
      modeName: paymentModes.name,
      recorderName: recorders.name,
      deciderName: deciders.name,
    })
    .from(payments)
    .innerJoin(deals, eq(payments.dealId, deals.id))
    .innerJoin(clients, eq(payments.clientId, clients.id))
    .leftJoin(paymentModes, eq(payments.paymentModeId, paymentModes.id))
    .innerJoin(recorders, eq(payments.recordedById, recorders.id))
    .leftJoin(deciders, eq(payments.decidedById, deciders.id))
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(desc(payments.occurredAt), desc(payments.sequence));

  return rows.map((r) => ({
    ...r.payment,
    occurredAt: r.payment.occurredAt.toISOString(),
    decidedAt: r.payment.decidedAt?.toISOString() ?? null,
    createdAt: r.payment.createdAt.toISOString(),
    dealNumber: r.dealNumber,
    dealTitle: r.dealTitle,
    clientName: r.clientName,
    modeName: r.modeName,
    recorderName: r.recorderName,
    deciderName: r.deciderName,
  }));
}

export async function listInstallmentsDue(
  db: Db,
  actorOrDto: Actor | StaffDto,
  { beforeDate }: { beforeDate?: string } = {},
) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot view installments");
  }
  const vis = await visiblePaymentsWhere(db, actor);
  const clauses: SQL[] = [
    eq(payments.kind, "installment_scheduled"),
    sql`${payments.approvalStatus} <> 'rejected'`,
    sql`not exists (select 1 from ${payments} f where f.fulfills_payment_id = ${payments.id} and f.approval_status <> 'rejected')`,
  ];
  if (vis) clauses.push(vis);
  if (beforeDate) clauses.push(lte(payments.dueDate, beforeDate));

  const rows = await db
    .select({
      payment: payments,
      dealNumber: deals.dealNumber,
      dealTitle: deals.title,
      clientName: clients.name,
    })
    .from(payments)
    .innerJoin(deals, eq(payments.dealId, deals.id))
    .innerJoin(clients, eq(payments.clientId, clients.id))
    .where(and(...clauses))
    .orderBy(payments.dueDate);

  return rows.map((r) => ({
    ...r.payment,
    occurredAt: r.payment.occurredAt.toISOString(),
    decidedAt: r.payment.decidedAt?.toISOString() ?? null,
    createdAt: r.payment.createdAt.toISOString(),
    dealNumber: r.dealNumber,
    dealTitle: r.dealTitle,
    clientName: r.clientName,
  }));
}
