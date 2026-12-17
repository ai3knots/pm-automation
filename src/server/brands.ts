import { and, asc, eq, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { brands, leadSources, paymentModes } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { type Actor, can } from "../lib/rbac";
import { ensureActor } from "./access";
import { AppError } from "./errors";
import { parse, parseId } from "./validation";
import {
  brandCreate,
  brandUpdate,
  leadSourceCreate,
  leadSourceUpdate,
  paymentModeCreate,
  paymentModeUpdate,
} from "./validation-commercial";

async function requireCatalogAdmin(db: Db, actorOrDto: Actor | StaffDto) {
  const actor = await ensureActor(db, actorOrDto);
  if (
    !actor.traits.isSystemAdmin &&
    !can(actor, "projects.financials.read", "all") &&
    !can(actor, "staff.manage", "all")
  ) {
    throw new AppError(403, "Only commercial or system admins can manage catalog settings");
  }
  return actor;
}

// ---------------------------------------------------------------------------
// Brands
// ---------------------------------------------------------------------------

export async function listBrands(db: Db, { includeInactive = false }: { includeInactive?: boolean } = {}) {
  return db
    .select()
    .from(brands)
    .where(includeInactive ? undefined : eq(brands.isActive, true))
    .orderBy(asc(brands.name));
}

export async function getBrand(db: Db, id: string) {
  const [row] = await db.select().from(brands).where(eq(brands.id, parseId(id)));
  if (!row) throw new AppError(404, "Brand not found");
  return row;
}

export async function createBrand(db: Db, actor: Actor | StaffDto, input: unknown) {
  await requireCatalogAdmin(db, actor);
  const values = parse(brandCreate, input);
  const [existing] = await db
    .select({ id: brands.id })
    .from(brands)
    .where(sql`lower(${brands.slug}) = ${values.slug}`);
  if (existing) throw new AppError(409, `Brand slug "${values.slug}" already exists`);

  const [row] = await db.insert(brands).values(values).returning();
  return row;
}

export async function updateBrand(db: Db, actor: Actor | StaffDto, id: string, input: unknown) {
  await requireCatalogAdmin(db, actor);
  const brandId = parseId(id);
  const values = parse(brandUpdate, input);
  const [current] = await db.select().from(brands).where(eq(brands.id, brandId));
  if (!current) throw new AppError(404, "Brand not found");

  if (values.slug && values.slug !== current.slug) {
    const [existing] = await db
      .select({ id: brands.id })
      .from(brands)
      .where(sql`lower(${brands.slug}) = ${values.slug}`);
    if (existing && existing.id !== brandId) {
      throw new AppError(409, `Brand slug "${values.slug}" already exists`);
    }
  }

  const [row] = await db.update(brands).set(values).where(eq(brands.id, brandId)).returning();
  return row;
}

// ---------------------------------------------------------------------------
// Lead Sources
// ---------------------------------------------------------------------------

export async function listLeadSources(
  db: Db,
  { includeInactive = false }: { includeInactive?: boolean } = {},
) {
  return db
    .select()
    .from(leadSources)
    .where(includeInactive ? undefined : eq(leadSources.isActive, true))
    .orderBy(asc(leadSources.name));
}

export async function getLeadSource(db: Db, id: string) {
  const [row] = await db.select().from(leadSources).where(eq(leadSources.id, parseId(id)));
  if (!row) throw new AppError(404, "Lead source not found");
  return row;
}

export async function createLeadSource(db: Db, actor: Actor | StaffDto, input: unknown) {
  await requireCatalogAdmin(db, actor);
  const values = parse(leadSourceCreate, input);
  const [existing] = await db
    .select({ id: leadSources.id })
    .from(leadSources)
    .where(sql`lower(${leadSources.slug}) = ${values.slug}`);
  if (existing) throw new AppError(409, `Lead source slug "${values.slug}" already exists`);

  const [row] = await db.insert(leadSources).values(values).returning();
  return row;
}

export async function updateLeadSource(db: Db, actor: Actor | StaffDto, id: string, input: unknown) {
  await requireCatalogAdmin(db, actor);
  const sourceId = parseId(id);
  const values = parse(leadSourceUpdate, input);
  const [current] = await db.select().from(leadSources).where(eq(leadSources.id, sourceId));
  if (!current) throw new AppError(404, "Lead source not found");

  if (values.slug && values.slug !== current.slug) {
    const [existing] = await db
      .select({ id: leadSources.id })
      .from(leadSources)
      .where(sql`lower(${leadSources.slug}) = ${values.slug}`);
    if (existing && existing.id !== sourceId) {
      throw new AppError(409, `Lead source slug "${values.slug}" already exists`);
    }
  }

  const [row] = await db
    .update(leadSources)
    .set(values)
    .where(eq(leadSources.id, sourceId))
    .returning();
  return row;
}

// ---------------------------------------------------------------------------
// Payment Modes
// ---------------------------------------------------------------------------

export async function listPaymentModes(
  db: Db,
  { includeInactive = false, brandId }: { includeInactive?: boolean; brandId?: string } = {},
) {
  const filters = [];
  if (!includeInactive) filters.push(eq(paymentModes.isActive, true));
  if (brandId) filters.push(eq(paymentModes.brandId, parseId(brandId)));
  return db
    .select()
    .from(paymentModes)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(asc(paymentModes.name));
}

export async function getPaymentMode(db: Db, id: string) {
  const [row] = await db.select().from(paymentModes).where(eq(paymentModes.id, parseId(id)));
  if (!row) throw new AppError(404, "Payment mode not found");
  return row;
}

export async function createPaymentMode(db: Db, actor: Actor | StaffDto, input: unknown) {
  await requireCatalogAdmin(db, actor);
  const values = parse(paymentModeCreate, input);
  const [existing] = await db
    .select({ id: paymentModes.id })
    .from(paymentModes)
    .where(sql`lower(${paymentModes.slug}) = ${values.slug}`);
  if (existing) throw new AppError(409, `Payment mode slug "${values.slug}" already exists`);

  const [row] = await db.insert(paymentModes).values(values).returning();
  return row;
}

export async function updatePaymentMode(db: Db, actor: Actor | StaffDto, id: string, input: unknown) {
  await requireCatalogAdmin(db, actor);
  const modeId = parseId(id);
  const values = parse(paymentModeUpdate, input);
  const [current] = await db.select().from(paymentModes).where(eq(paymentModes.id, modeId));
  if (!current) throw new AppError(404, "Payment mode not found");

  if (values.slug && values.slug !== current.slug) {
    const [existing] = await db
      .select({ id: paymentModes.id })
      .from(paymentModes)
      .where(sql`lower(${paymentModes.slug}) = ${values.slug}`);
    if (existing && existing.id !== modeId) {
      throw new AppError(409, `Payment mode slug "${values.slug}" already exists`);
    }
  }

  const [row] = await db
    .update(paymentModes)
    .set(values)
    .where(eq(paymentModes.id, modeId))
    .returning();
  return row;
}
