import ExcelJS from "exceljs";
import { and, asc, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { clients, exportLogs, projects, staffUsers } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { type Actor, can } from "../lib/rbac";
import { ensureActor, visibleProjectsWhere } from "./access";
import { listDeals, type ListDealsFilter } from "./deals";
import { AppError } from "./errors";
import { listLeads, type ListLeadsFilter } from "./leads";
import { listPayments, type ListPaymentsFilter } from "./payments";

const FORMULA_INJECTION_RE = /^[=+\-@\t\r]/;

/** OWASP CSV formula-injection neutralization + RFC-4180 quoting. */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_INJECTION_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str) || str.startsWith("'")) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function sanitizeSpreadsheetValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  const str = value instanceof Date ? value.toISOString() : String(value);
  return FORMULA_INJECTION_RE.test(str) ? `'${str}` : str;
}

export function rowsToCsv(
  columns: readonly { key: string; header: string }[],
  rows: readonly Record<string, unknown>[],
): string {
  const headerLine = columns.map((c) => escapeCsvCell(c.header)).join(",");
  const dataLines = rows.map((row) =>
    columns.map((c) => escapeCsvCell(row[c.key])).join(","),
  );
  return [headerLine, ...dataLines].join("\r\n");
}

export async function rowsToXlsxBuffer(
  sheetName: string,
  columns: readonly { key: string; header: string }[],
  rows: readonly Record<string, unknown>[],
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.key, width: 22 }));
  for (const row of rows) {
    const sanitized: Record<string, unknown> = {};
    for (const c of columns) {
      sanitized[c.key] = sanitizeSpreadsheetValue(row[c.key]);
    }
    sheet.addRow(sanitized);
  }
  const buf = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

async function logExport(
  db: Db,
  actorId: string,
  entityType: string,
  format: "csv" | "xlsx",
  filters: Record<string, unknown>,
  rowCount: number,
) {
  await db.insert(exportLogs).values({
    actorId,
    entityType,
    format,
    filters,
    rowCount,
  });
}

async function buildExportResult(
  db: Db,
  actorId: string,
  entityType: string,
  format: "csv" | "xlsx",
  filters: Record<string, unknown>,
  columns: readonly { key: string; header: string }[],
  rows: readonly Record<string, unknown>[],
) {
  await logExport(db, actorId, entityType, format, filters, rows.length);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "xlsx") {
    const body = await rowsToXlsxBuffer(entityType, columns, rows);
    return {
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileName: `${entityType}-${stamp}.xlsx`,
      body,
      rowCount: rows.length,
    };
  }
  const csv = rowsToCsv(columns, rows);
  return {
    contentType: "text/csv; charset=utf-8",
    fileName: `${entityType}-${stamp}.csv`,
    body: csv,
    rowCount: rows.length,
  };
}

export async function exportLeads(
  db: Db,
  actorOrDto: Actor | StaffDto,
  format: "csv" | "xlsx" = "csv",
  filters: ListLeadsFilter = {},
) {
  const actor = await ensureActor(db, actorOrDto);
  const rows = await listLeads(db, actor, filters);
  const columns = [
    { key: "id", header: "ID" },
    { key: "name", header: "Name" },
    { key: "email", header: "Email" },
    { key: "phone", header: "Phone" },
    { key: "status", header: "Status" },
    { key: "leadStage", header: "Stage" },
    { key: "brandName", header: "Brand" },
    { key: "sourceName", header: "Source" },
    { key: "ownerName", header: "Owner" },
    { key: "gclid", header: "GCLID" },
    { key: "keyword", header: "Keyword" },
    { key: "campaign", header: "Campaign" },
    { key: "nextFollowUpAt", header: "Next Follow-up" },
    { key: "updatedAt", header: "Updated At" },
  ] as const;
  return buildExportResult(db, actor.id, "leads", format, filters, columns, rows);
}

export async function exportDeals(
  db: Db,
  actorOrDto: Actor | StaffDto,
  format: "csv" | "xlsx" = "csv",
  filters: ListDealsFilter = {},
) {
  const actor = await ensureActor(db, actorOrDto);
  const rows = await listDeals(db, actor, filters);
  const columns = [
    { key: "dealNumber", header: "Deal #" },
    { key: "title", header: "Title" },
    { key: "kind", header: "Kind" },
    { key: "status", header: "Status" },
    { key: "clientName", header: "Client" },
    { key: "brandName", header: "Brand" },
    { key: "sellerName", header: "Seller" },
    { key: "grossAmountCents", header: "Gross (Cents)" },
    { key: "approvedPaidCents", header: "Net Paid (Cents)" },
    { key: "owedCents", header: "Owed (Cents)" },
    { key: "balanceState", header: "Balance State" },
    { key: "handoffStatus", header: "Handoff Status" },
    { key: "closedAt", header: "Closed At" },
  ] as const;
  return buildExportResult(db, actor.id, "deals", format, filters, columns, rows);
}

export async function exportPayments(
  db: Db,
  actorOrDto: Actor | StaffDto,
  format: "csv" | "xlsx" = "csv",
  filters: ListPaymentsFilter = {},
) {
  const actor = await ensureActor(db, actorOrDto);
  const rows = await listPayments(db, actor, filters);
  const columns = [
    { key: "sequence", header: "Seq #" },
    { key: "dealNumber", header: "Deal #" },
    { key: "clientName", header: "Client" },
    { key: "kind", header: "Kind" },
    { key: "approvalStatus", header: "Approval Status" },
    { key: "amountCents", header: "Amount (Cents)" },
    { key: "processorFeeCents", header: "Fee (Cents)" },
    { key: "currency", header: "Currency" },
    { key: "modeName", header: "Payment Mode" },
    { key: "externalRef", header: "External Ref" },
    { key: "recorderName", header: "Recorded By" },
    { key: "deciderName", header: "Decided By" },
    { key: "occurredAt", header: "Occurred At" },
  ] as const;
  return buildExportResult(db, actor.id, "payments", format, filters, columns, rows);
}

export async function exportProjectsSheet(
  db: Db,
  actorOrDto: Actor | StaffDto,
  format: "csv" | "xlsx" = "csv",
) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "projects.read")) {
    throw new AppError(403, "Your role cannot export projects");
  }
  const vis = await visibleProjectsWhere(db, actor, "projects.read");
  const canFinancials = can(actor, "projects.financials.read");

  const rows = await db
    .select({
      id: projects.id,
      bookTitle: projects.bookTitle,
      clientName: clients.name,
      stage: projects.stage,
      state: projects.state,
      pmName: staffUsers.name,
      startDate: projects.startDate,
      endDate: projects.endDate,
      budgetCents: projects.budgetCents,
    })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(staffUsers, eq(projects.pmId, staffUsers.id))
    .where(and(vis))
    .orderBy(asc(projects.bookTitle));

  const safeRows = rows.map((r) => ({
    ...r,
    budgetCents: canFinancials ? r.budgetCents : null,
  }));

  const columns = [
    { key: "id", header: "ID" },
    { key: "bookTitle", header: "Book Title" },
    { key: "clientName", header: "Client" },
    { key: "stage", header: "Stage" },
    { key: "state", header: "State" },
    { key: "pmName", header: "PM" },
    { key: "startDate", header: "Start Date" },
    { key: "endDate", header: "End Date" },
    ...(canFinancials ? [{ key: "budgetCents", header: "Budget (Cents)" }] : []),
  ] as const;

  return buildExportResult(db, actor.id, "projects", format, {}, columns, safeRows);
}
