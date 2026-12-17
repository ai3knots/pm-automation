import { and, asc, eq, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { taskChecklists, taskMembers, tasks } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { generateKeyBetween } from "../lib/fractional-index";
import type { Actor } from "../lib/rbac";
import { canEditCard } from "../lib/task-board";
import { ensureActor } from "./access";
import { AppError } from "./errors";
import { requireCard } from "./tasks";
import { parse, parseId } from "./validation";
import { checklistCreate, checklistUpdate } from "./validation-tasks";

export const MAX_CHECKLIST_ITEMS = 50;

export type ChecklistItemDto = {
  id: string;
  taskId: string;
  title: string;
  position: string;
  completed: boolean;
  completedAt: string | null;
  completedById: string | null;
  createdById: string | null;
  createdAt: string;
};

function toDto(row: typeof taskChecklists.$inferSelect): ChecklistItemDto {
  return {
    id: row.id,
    taskId: row.taskId,
    title: row.title,
    position: row.position,
    completed: row.completedAt !== null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    completedById: row.completedById,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
  };
}

async function assertCanModifyChecklist(
  db: Db,
  actor: Actor,
  card: typeof tasks.$inferSelect,
): Promise<void> {
  if (canEditCard(actor, { ownerId: card.assigneeId }) || card.assigneeId === actor.id) {
    return;
  }
  const [member] = await db
    .select({ staffId: taskMembers.staffId })
    .from(taskMembers)
    .where(and(eq(taskMembers.taskId, card.id), eq(taskMembers.staffId, actor.id)));
  if (!member) {
    throw new AppError(403, "Only people working on or managing this card can edit its checklist");
  }
}

async function resolvePosition(
  db: Db,
  taskId: string,
  {
    position,
    beforeId,
    afterId,
  }: { position?: string; beforeId?: string; afterId?: string },
): Promise<string> {
  if (position) return position;
  const items = await db
    .select({ id: taskChecklists.id, position: taskChecklists.position })
    .from(taskChecklists)
    .where(eq(taskChecklists.taskId, taskId))
    .orderBy(asc(taskChecklists.position), asc(taskChecklists.createdAt));

  if (beforeId || afterId) {
    const afterPos = afterId ? items.find((i) => i.id === afterId)?.position ?? null : null;
    const beforePos = beforeId ? items.find((i) => i.id === beforeId)?.position ?? null : null;
    if (afterId && !afterPos) throw new AppError(404, "Reference checklist item not found");
    if (beforeId && !beforePos) throw new AppError(404, "Reference checklist item not found");
    try {
      return generateKeyBetween(afterPos, beforePos);
    } catch {
      throw new AppError(400, "Invalid checklist item order");
    }
  }

  const last = items[items.length - 1];
  return generateKeyBetween(last?.position ?? null, null);
}

export async function listChecklists(
  db: Db,
  actorOrDto: Actor | StaffDto,
  taskId: string,
): Promise<ChecklistItemDto[]> {
  const actor = await ensureActor(db, actorOrDto);
  const card = await requireCard(db, actor, taskId);
  const rows = await db
    .select()
    .from(taskChecklists)
    .where(eq(taskChecklists.taskId, card.id))
    .orderBy(asc(taskChecklists.position), asc(taskChecklists.createdAt));
  return rows.map(toDto);
}

export async function addChecklistItem(
  db: Db,
  actorOrDto: Actor | StaffDto,
  taskId: string,
  input: unknown,
): Promise<ChecklistItemDto> {
  const data = parse(checklistCreate, input);
  return db.transaction(async (tx) => {
    const actor = await ensureActor(tx, actorOrDto);
    const card = await requireCard(tx, actor, taskId);
    if (card.archivedAt !== null) {
      throw new AppError(400, "Cannot edit checklist on an archived card");
    }
    await assertCanModifyChecklist(tx, actor, card);

    const existing = await tx
      .select({ id: taskChecklists.id })
      .from(taskChecklists)
      .where(eq(taskChecklists.taskId, card.id));
    if (existing.length >= MAX_CHECKLIST_ITEMS) {
      throw new AppError(400, `A card can have at most ${MAX_CHECKLIST_ITEMS} checklist items`);
    }

    const position = await resolvePosition(tx, card.id, data);
    const [created] = await tx
      .insert(taskChecklists)
      .values({
        taskId: card.id,
        title: data.title,
        position,
        createdById: actor.id,
      })
      .returning();
    return toDto(created);
  });
}

export async function updateChecklistItem(
  db: Db,
  actorOrDto: Actor | StaffDto,
  taskId: string,
  itemId: string,
  input: unknown,
): Promise<ChecklistItemDto> {
  const data = parse(checklistUpdate, input);
  const parsedItemId = parseId(itemId);
  return db.transaction(async (tx) => {
    const actor = await ensureActor(tx, actorOrDto);
    const card = await requireCard(tx, actor, taskId);
    if (card.archivedAt !== null) {
      throw new AppError(400, "Cannot edit checklist on an archived card");
    }
    await assertCanModifyChecklist(tx, actor, card);

    const [current] = await tx
      .select()
      .from(taskChecklists)
      .where(and(eq(taskChecklists.id, parsedItemId), eq(taskChecklists.taskId, card.id)));
    if (!current) throw new AppError(404, "Checklist item not found");

    const updates: Partial<typeof taskChecklists.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (data.title !== undefined) updates.title = data.title;
    if (data.completed !== undefined) {
      updates.completedAt = data.completed ? new Date() : null;
      updates.completedById = data.completed ? actor.id : null;
    }
    if (data.position !== undefined || data.beforeId !== undefined || data.afterId !== undefined) {
      updates.position = await resolvePosition(tx, card.id, data);
    }

    const [updated] = await tx
      .update(taskChecklists)
      .set(updates)
      .where(and(eq(taskChecklists.id, current.id), isNull(tasks.archivedAt).mapWith(() => true) ? eq(taskChecklists.taskId, card.id) : eq(taskChecklists.taskId, card.id)))
      .returning();
    return toDto(updated);
  });
}

export async function deleteChecklistItem(
  db: Db,
  actorOrDto: Actor | StaffDto,
  taskId: string,
  itemId: string,
): Promise<{ ok: true }> {
  const parsedItemId = parseId(itemId);
  return db.transaction(async (tx) => {
    const actor = await ensureActor(tx, actorOrDto);
    const card = await requireCard(tx, actor, taskId);
    if (card.archivedAt !== null) {
      throw new AppError(400, "Cannot edit checklist on an archived card");
    }
    await assertCanModifyChecklist(tx, actor, card);

    const deleted = await tx
      .delete(taskChecklists)
      .where(and(eq(taskChecklists.id, parsedItemId), eq(taskChecklists.taskId, card.id)))
      .returning({ id: taskChecklists.id });
    if (deleted.length === 0) throw new AppError(404, "Checklist item not found");
    return { ok: true };
  });
}
