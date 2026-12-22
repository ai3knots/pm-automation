import { asc, eq, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { brands } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { type Actor, can } from "../lib/rbac";
import { ensureActor } from "./access";
import { AppError } from "./errors";
import { parse, parseId } from "./validation";
import {
  brandCreate,
  brandUpdate,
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
