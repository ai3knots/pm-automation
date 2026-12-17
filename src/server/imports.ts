import { Readable } from "node:stream";

import ExcelJS from "exceljs";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  brands,
  clients,
  dealEvents,
  dealItems,
  deals,
  importBatches,
  importBatchRows,
  leadEvents,
  leadSources,
  staffUsers,
} from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { LEAD_STAGES, type LeadStage } from "../lib/leads";
import { type Actor, can } from "../lib/rbac";
import { ensureActor } from "./access";
import { storeFile } from "./attachment-store";
import { AppError } from "./errors";
import { escapeCsvCell } from "./exports";
import { parseId } from "./validation";

function requireImportAccess(actor: Actor) {
  if (!actor.traits.isSystemAdmin && !can(actor, "leads.write") && !can(actor, "projects.financials.read")) {
    throw new AppError(403, "Your role cannot import data");
  }
}

async function parseSpreadsheet(fileName: string, bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  const isCsv = fileName.toLowerCase().endsWith(".csv");
  const buf = Buffer.from(bytes);

  const worksheet = isCsv
    ? await workbook.csv.read(Readable.from(buf))
    : (await workbook.xlsx.load(buf as unknown as ArrayBuffer)).worksheets[0];

  if (!worksheet) {
    throw new AppError(400, "No worksheet found in uploaded file");
  }

  const headers: string[] = [];
  const rows: Record<string, unknown>[] = [];

  worksheet.eachRow((row, rowNumber) => {
    const values = row.values as unknown[];
    if (rowNumber === 1) {
      for (let i = 1; i < values.length; i += 1) {
        const h = String(values[i] ?? "").trim();
        headers.push(h || `column_${i}`);
      }
      return;
    }

    const record: Record<string, unknown> = {};
    let hasValue = false;
    for (let i = 0; i < headers.length; i += 1) {
      const raw = values[i + 1];
      const cellVal =
        raw && typeof raw === "object" && "text" in raw
          ? (raw as { text: unknown }).text
          : raw && typeof raw === "object" && "result" in raw
            ? (raw as { result: unknown }).result
            : raw;
      const str = cellVal === undefined || cellVal === null ? "" : String(cellVal).trim();
      if (str !== "") hasValue = true;
      record[headers[i]] = str || null;
    }
    if (hasValue) rows.push(record);
  });

  if (headers.length === 0 || rows.length === 0) {
    throw new AppError(400, "The uploaded file has no data rows");
  }
  return { headers, rows };
}

export async function listImportBatches(db: Db, actorOrDto: Actor | StaffDto) {
  const actor = await ensureActor(db, actorOrDto);
  requireImportAccess(actor);
  const rows = await db
    .select()
    .from(importBatches)
    .where(actor.traits.isSystemAdmin ? undefined : eq(importBatches.uploadedById, actor.id))
    .orderBy(sql`${importBatches.createdAt} desc`)
    .limit(50);

  return rows.map((b) => ({
    ...b,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
    committedAt: b.committedAt?.toISOString() ?? null,
  }));
}

export async function getImportBatch(db: Db, actorOrDto: Actor | StaffDto, batchId: string) {
  const actor = await ensureActor(db, actorOrDto);
  requireImportAccess(actor);
  const bid = parseId(batchId);
  const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, bid));
  if (!batch) throw new AppError(404, "Import batch not found");
  if (!actor.traits.isSystemAdmin && batch.uploadedById !== actor.id) {
    throw new AppError(403, "You can only view your own import batches");
  }

  const rows = await db
    .select()
    .from(importBatchRows)
    .where(eq(importBatchRows.batchId, bid))
    .orderBy(asc(importBatchRows.rowNumber))
    .limit(200);

  return {
    ...batch,
    createdAt: batch.createdAt.toISOString(),
    updatedAt: batch.updatedAt.toISOString(),
    committedAt: batch.committedAt?.toISOString() ?? null,
    rows,
  };
}

/** Stage 1: Upload & parse CSV/XLSX into `import_batches` + `import_batch_rows`. */
export async function uploadImportBatch(
  db: Db,
  actorOrDto: Actor | StaffDto,
  {
    entityType,
    fileName,
    bytes,
  }: { entityType: "leads" | "legacy_deals"; fileName: string; bytes: Uint8Array },
) {
  const actor = await ensureActor(db, actorOrDto);
  requireImportAccess(actor);

  const { headers, rows } = await parseSpreadsheet(fileName, bytes);
  const storageName = await storeFile(bytes);

  const batch = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(importBatches)
      .values({
        entityType,
        fileName,
        storageName,
        uploadedById: actor.id,
        status: "uploaded",
        summaryCounts: { totalRows: rows.length },
      })
      .returning();

    const CHUNK = 200;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      await tx.insert(importBatchRows).values(
        slice.map((rawData, idx) => ({
          batchId: created.id,
          rowNumber: i + idx + 2,
          rawData,
          status: "valid" as const,
          errors: [],
        })),
      );
    }
    return created;
  });

  return {
    batchId: batch.id,
    headers,
    totalRows: rows.length,
    sampleRows: rows.slice(0, 5),
  };
}

/** Stage 2: Save column mapping, value mappings, and duplicate policy. */
export async function mapImportBatch(
  db: Db,
  actorOrDto: Actor | StaffDto,
  batchId: string,
  {
    columnMapping,
    valueMappings,
    duplicatePolicy,
  }: {
    columnMapping: Record<string, string>;
    valueMappings?: Record<string, Record<string, string>>;
    duplicatePolicy?: "skip" | "update_blanks" | "error";
  },
) {
  const actor = await ensureActor(db, actorOrDto);
  requireImportAccess(actor);
  const bid = parseId(batchId);
  const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, bid));
  if (!batch) throw new AppError(404, "Import batch not found");
  if (batch.status === "committed") throw new AppError(409, "Batch is already committed");

  const [updated] = await db
    .update(importBatches)
    .set({
      columnMapping,
      valueMappings: valueMappings ?? batch.valueMappings,
      duplicatePolicy: duplicatePolicy ?? batch.duplicatePolicy,
      status: "mapped",
    })
    .where(eq(importBatches.id, bid))
    .returning();

  return updated;
}

/** Stage 3: Dry-run validation against DB constraints, brands, staff, and duplicate emails. */
export async function validateImportBatch(
  db: Db,
  actorOrDto: Actor | StaffDto,
  batchId: string,
) {
  const actor = await ensureActor(db, actorOrDto);
  requireImportAccess(actor);
  const bid = parseId(batchId);
  const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, bid));
  if (!batch) throw new AppError(404, "Import batch not found");
  if (!batch.columnMapping) throw new AppError(400, "Map columns before validating");

  const [rows, allBrands, allSources, allStaff, existingClients] = await Promise.all([
    db
      .select()
      .from(importBatchRows)
      .where(eq(importBatchRows.batchId, bid))
      .orderBy(asc(importBatchRows.rowNumber)),
    db.select({ id: brands.id, slug: brands.slug, name: brands.name }).from(brands),
    db.select({ id: leadSources.id, slug: leadSources.slug, name: leadSources.name }).from(leadSources),
    db.select({ id: staffUsers.id, email: staffUsers.email, name: staffUsers.name }).from(staffUsers),
    db.select({ id: clients.id, email: clients.email }).from(clients),
  ]);

  const brandByKey = new Map<string, string>();
  for (const b of allBrands) {
    brandByKey.set(b.slug.toLowerCase(), b.id);
    brandByKey.set(b.name.toLowerCase(), b.id);
  }
  const sourceByKey = new Map<string, string>();
  for (const s of allSources) {
    sourceByKey.set(s.slug.toLowerCase(), s.id);
    sourceByKey.set(s.name.toLowerCase(), s.id);
  }
  const staffByKey = new Map<string, string>();
  for (const u of allStaff) {
    staffByKey.set(u.email.toLowerCase(), u.id);
    staffByKey.set(u.name.toLowerCase(), u.id);
  }
  const clientByEmail = new Map<string, string>();
  for (const c of existingClients) {
    if (c.email) clientByEmail.set(c.email.toLowerCase(), c.id);
  }

  const colMap = batch.columnMapping;
  const valMap = batch.valueMappings ?? {};
  const counts = { total: rows.length, valid: 0, warning: 0, error: 0 };

  for (const row of rows) {
    const errors: string[] = [];
    const normalized: Record<string, unknown> = {};

    for (const [targetField, sourceCol] of Object.entries(colMap)) {
      if (!sourceCol) continue;
      let val = row.rawData[sourceCol];
      if (val !== null && val !== undefined && valMap[targetField]) {
        const mapped = valMap[targetField][String(val)];
        if (mapped !== undefined) val = mapped;
      }
      normalized[targetField] = val ?? null;
    }

    const name = typeof normalized.name === "string" ? normalized.name.trim() : "";
    if (!name) errors.push("Missing required name");

    const rawEmail = typeof normalized.email === "string" ? normalized.email.trim().toLowerCase() : "";
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      errors.push(`Invalid email: ${rawEmail}`);
    }
    normalized.email = rawEmail || null;

    if (typeof normalized.brand === "string" && normalized.brand.trim()) {
      const bidFound = brandByKey.get(normalized.brand.trim().toLowerCase());
      if (!bidFound) errors.push(`Unknown brand: ${normalized.brand}`);
      else normalized.brandId = bidFound;
    }
    if (typeof normalized.source === "string" && normalized.source.trim()) {
      const sidFound = sourceByKey.get(normalized.source.trim().toLowerCase());
      if (!sidFound) errors.push(`Unknown source: ${normalized.source}`);
      else normalized.sourceId = sidFound;
    }
    if (typeof normalized.owner === "string" && normalized.owner.trim()) {
      const uidFound = staffByKey.get(normalized.owner.trim().toLowerCase());
      if (!uidFound) errors.push(`Unknown staff owner: ${normalized.owner}`);
      else normalized.ownerId = uidFound;
    }
    if (typeof normalized.leadStage === "string" && normalized.leadStage.trim()) {
      const st = normalized.leadStage.trim().toLowerCase() as LeadStage;
      if (!LEAD_STAGES.includes(st) || st === "won") {
        errors.push(`Invalid open lead stage: ${normalized.leadStage}`);
      } else {
        normalized.leadStage = st;
      }
    }

    const matchedClientId = rawEmail ? (clientByEmail.get(rawEmail) ?? null) : null;
    if (matchedClientId && batch.duplicatePolicy === "error") {
      errors.push(`Duplicate email already exists: ${rawEmail}`);
    }

    const status = errors.length > 0 ? "error" : matchedClientId ? "warning" : "valid";
    counts[status] += 1;

    await db
      .update(importBatchRows)
      .set({ normalizedData: normalized, errors, matchedClientId, status })
      .where(eq(importBatchRows.id, row.id));
  }

  await db
    .update(importBatches)
    .set({ status: "validated", summaryCounts: counts })
    .where(eq(importBatches.id, bid));

  return { batchId: bid, counts };
}

export async function getImportErrorsCsv(db: Db, actorOrDto: Actor | StaffDto, batchId: string) {
  const actor = await ensureActor(db, actorOrDto);
  requireImportAccess(actor);
  const bid = parseId(batchId);
  const rows = await db
    .select()
    .from(importBatchRows)
    .where(and(eq(importBatchRows.batchId, bid), eq(importBatchRows.status, "error")))
    .orderBy(asc(importBatchRows.rowNumber));

  const lines = ["row_number,errors,raw_data"];
  for (const r of rows) {
    lines.push(
      [
        escapeCsvCell(r.rowNumber),
        escapeCsvCell(r.errors.join("; ")),
        escapeCsvCell(JSON.stringify(r.rawData)),
      ].join(","),
    );
  }
  return lines.join("\r\n");
}

/** Stage 4: Chunked transactional commit of validated rows. */
export async function commitImportBatch(db: Db, actorOrDto: Actor | StaffDto, batchId: string) {
  const actor = await ensureActor(db, actorOrDto);
  requireImportAccess(actor);
  const bid = parseId(batchId);

  return db.transaction(async (tx) => {
    const [batch] = await tx
      .select()
      .from(importBatches)
      .where(eq(importBatches.id, bid))
      .for("update");
    if (!batch) throw new AppError(404, "Import batch not found");
    if (batch.status !== "validated") {
      throw new AppError(409, "Validate the import batch before committing");
    }

    const rows = await tx
      .select()
      .from(importBatchRows)
      .where(and(eq(importBatchRows.batchId, bid), inArray(importBatchRows.status, ["valid", "warning"])))
      .orderBy(asc(importBatchRows.rowNumber));

    const summary = { created: 0, updated: 0, skipped: 0 };

    for (const row of rows) {
      const data = row.normalizedData ?? {};
      if (batch.entityType === "leads") {
        if (row.matchedClientId) {
          if (batch.duplicatePolicy === "skip") {
            await tx
              .update(importBatchRows)
              .set({ status: "skipped" })
              .where(eq(importBatchRows.id, row.id));
            summary.skipped += 1;
            continue;
          }
          if (batch.duplicatePolicy === "update_blanks") {
            const [existing] = await tx
              .select()
              .from(clients)
              .where(eq(clients.id, row.matchedClientId));
            if (existing) {
              const patch: Record<string, unknown> = {};
              if (!existing.phone && data.phone) patch.phone = String(data.phone);
              if (!existing.brandId && data.brandId) patch.brandId = String(data.brandId);
              if (!existing.sourceId && data.sourceId) patch.sourceId = String(data.sourceId);
              if (!existing.notes && data.notes) patch.notes = String(data.notes);
              if (Object.keys(patch).length > 0) {
                await tx.update(clients).set(patch).where(eq(clients.id, existing.id));
              }
            }
            await tx
              .update(importBatchRows)
              .set({ status: "updated", createdEntityId: row.matchedClientId })
              .where(eq(importBatchRows.id, row.id));
            summary.updated += 1;
            continue;
          }
        }

        const [created] = await tx
          .insert(clients)
          .values({
            name: String(data.name ?? "Imported Lead"),
            email: (data.email as string | null) ?? null,
            phone: (data.phone as string | null) ?? null,
            brandId: (data.brandId as string | null) ?? null,
            sourceId: (data.sourceId as string | null) ?? null,
            ownerId: (data.ownerId as string | null) ?? null,
            leadStage: ((data.leadStage as LeadStage | undefined) ?? "new"),
            notes: (data.notes as string | null) ?? null,
            poolEnteredAt: data.ownerId ? null : new Date(),
          })
          .returning({ id: clients.id });

        await tx.insert(leadEvents).values({
          clientId: created.id,
          actorId: actor.id,
          kind: "imported",
          summary: `Imported from ${batch.fileName} (row ${row.rowNumber})`,
        });

        await tx
          .update(importBatchRows)
          .set({ status: "created", createdEntityId: created.id })
          .where(eq(importBatchRows.id, row.id));
        summary.created += 1;
      } else {
        // legacy_deals
        let clientId = row.matchedClientId;
        if (!clientId) {
          const [createdClient] = await tx
            .insert(clients)
            .values({
              name: String(data.name ?? "Imported Client"),
              email: (data.email as string | null) ?? null,
              phone: (data.phone as string | null) ?? null,
              brandId: (data.brandId as string | null) ?? null,
              status: "closed",
              leadStage: "won",
              closedAt: new Date(),
              closedById: actor.id,
            })
            .returning({ id: clients.id });
          clientId = createdClient.id;
        }
        const brandId = (data.brandId as string | null) ?? null;
        if (!brandId) {
          await tx
            .update(importBatchRows)
            .set({ status: "skipped", errors: ["Missing brandId for legacy deal"] })
            .where(eq(importBatchRows.id, row.id));
          summary.skipped += 1;
          continue;
        }
        const amountCents = Number(data.amountCents ?? 0);
        const [deal] = await tx
          .insert(deals)
          .values({
            dealNumber: `IMP-${Date.now().toString(36).toUpperCase()}-${row.rowNumber}`,
            clientId,
            brandId,
            kind: "front_sale",
            title: String(data.title ?? data.name ?? "Legacy Deal"),
            subtotalCents: amountCents,
            discountCents: 0,
            grossAmountCents: amountCents,
            status: "closed_won",
            primarySellerId: (data.ownerId as string | null) ?? actor.id,
            closedById: actor.id,
            handoffStatus: "not_required",
          })
          .returning({ id: deals.id });

        await tx.insert(dealItems).values({
          dealId: deal.id,
          name: String(data.title ?? "Legacy Service"),
          category: "other",
          unitPriceCents: amountCents,
          quantity: 1,
          lineTotalCents: amountCents,
        });
        await tx.insert(dealEvents).values({
          dealId: deal.id,
          actorId: actor.id,
          kind: "imported",
          summary: `Imported from ${batch.fileName} (row ${row.rowNumber})`,
        });
        await tx
          .update(importBatchRows)
          .set({ status: "created", createdEntityId: deal.id })
          .where(eq(importBatchRows.id, row.id));
        summary.created += 1;
      }
    }

    await tx
      .update(importBatches)
      .set({
        status: "committed",
        committedAt: new Date(),
        summaryCounts: summary,
      })
      .where(eq(importBatches.id, bid));

    return { batchId: bid, summary };
  });
}
