import { and, asc, eq, or } from "drizzle-orm";

import type { Db } from "../db/client";
import { savedGridViews } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import type { Actor } from "../lib/rbac";
import { ensureActor } from "./access";
import { AppError } from "./errors";
import { parse, parseId } from "./validation";
import { GRID_NAMES, gridViewCreate, gridViewUpdate } from "./validation-commercial";

export async function listGridViews(
  db: Db,
  actorOrDto: Actor | StaffDto,
  grid?: (typeof GRID_NAMES)[number],
) {
  const actor = await ensureActor(db, actorOrDto);
  const visibility = or(eq(savedGridViews.ownerId, actor.id), eq(savedGridViews.isShared, true))!;
  const rows = await db
    .select()
    .from(savedGridViews)
    .where(grid ? and(eq(savedGridViews.grid, grid), visibility) : visibility)
    .orderBy(asc(savedGridViews.name));

  return rows.map((v) => ({
    ...v,
    createdAt: v.createdAt.toISOString(),
    updatedAt: v.updatedAt.toISOString(),
  }));
}

export async function createGridView(db: Db, actorOrDto: Actor | StaffDto, input: unknown) {
  const actor = await ensureActor(db, actorOrDto);
  const values = parse(gridViewCreate, input);

  const [row] = await db
    .insert(savedGridViews)
    .values({
      grid: values.grid,
      name: values.name,
      ownerId: actor.id,
      isShared: values.isShared,
      filters: values.filters,
      columns: values.columns ?? null,
    })
    .returning();

  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function updateGridView(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
) {
  const actor = await ensureActor(db, actorOrDto);
  const vid = parseId(id);
  const values = parse(gridViewUpdate, input);

  const [existing] = await db.select().from(savedGridViews).where(eq(savedGridViews.id, vid));
  if (!existing) throw new AppError(404, "Saved view not found");
  if (existing.ownerId !== actor.id && !actor.traits.isSystemAdmin) {
    throw new AppError(403, "You can only edit your own saved views");
  }

  const [row] = await db
    .update(savedGridViews)
    .set(values)
    .where(eq(savedGridViews.id, vid))
    .returning();

  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteGridView(db: Db, actorOrDto: Actor | StaffDto, id: string) {
  const actor = await ensureActor(db, actorOrDto);
  const vid = parseId(id);

  const [existing] = await db.select().from(savedGridViews).where(eq(savedGridViews.id, vid));
  if (!existing) throw new AppError(404, "Saved view not found");
  if (existing.ownerId !== actor.id && !actor.traits.isSystemAdmin) {
    throw new AppError(403, "You can only delete your own saved views");
  }

  await db.delete(savedGridViews).where(eq(savedGridViews.id, vid));
  return { ok: true };
}
