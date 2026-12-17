import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import { type NotificationKind, notifications } from "@/db/schema";

import { AppError } from "./errors";
import { parseId } from "./validation";
import { parseComms, notificationsQuery } from "./validation-comms";

export type NotifyInput = {
  recipientId: string;
  actorId?: string | null;
  actorType?: "staff" | "ai" | "system";
  kind: NotificationKind;
  title: string;
  body?: string | null;
  href: string;
  entityType?: string | null;
  entityId?: string | null;
  dedupeKey?: string | null;
};

export type NotificationDto = {
  id: string;
  recipientId: string;
  actorId: string | null;
  actorType: "staff" | "ai" | "system";
  kind: NotificationKind;
  title: string;
  body: string | null;
  href: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
};

function toDto(row: typeof notifications.$inferSelect): NotificationDto {
  return {
    id: row.id,
    recipientId: row.recipientId,
    actorId: row.actorId,
    actorType: row.actorType,
    kind: row.kind,
    title: row.title,
    body: row.body,
    href: row.href,
    entityType: row.entityType,
    entityId: row.entityId,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Inserts a notification inside `dbOrTx` (deduping on `(recipientId, dedupeKey)` when set)
 * and emits `pg_notify('crm_notifications', ...)` so connected SSE streams wake up immediately.
 */
export async function notify(dbOrTx: Db, input: NotifyInput): Promise<NotificationDto | null> {
  const [inserted] = await dbOrTx
    .insert(notifications)
    .values({
      recipientId: input.recipientId,
      actorId: input.actorId ?? null,
      actorType: input.actorType ?? "system",
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
      href: input.href,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      dedupeKey: input.dedupeKey ?? null,
    })
    .onConflictDoNothing()
    .returning();

  if (!inserted) return null;

  const payload = JSON.stringify({
    id: inserted.id,
    recipientId: inserted.recipientId,
    kind: inserted.kind,
  });
  await dbOrTx.execute(sql`SELECT pg_notify('crm_notifications', ${payload})`);

  return toDto(inserted);
}

export async function getUnreadNotificationCount(db: Db, recipientId: string): Promise<number> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.recipientId, recipientId), isNull(notifications.readAt)));
  return count ?? 0;
}

export async function listNotifications(
  db: Db,
  recipientId: string,
  rawQuery: Record<string, unknown> = {},
): Promise<{ items: NotificationDto[]; unreadCount: number }> {
  const query = parseComms(notificationsQuery, rawQuery);
  const [rows, unreadCount] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.recipientId, recipientId),
          query.unreadOnly ? isNull(notifications.readAt) : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(query.limit),
    getUnreadNotificationCount(db, recipientId),
  ]);

  return {
    items: rows.map(toDto),
    unreadCount,
  };
}

export async function markNotificationRead(
  db: Db,
  recipientId: string,
  notificationId: string,
  now = new Date(),
): Promise<NotificationDto> {
  const id = parseId(notificationId);
  const [updated] = await db
    .update(notifications)
    .set({ readAt: now })
    .where(and(eq(notifications.id, id), eq(notifications.recipientId, recipientId)))
    .returning();

  if (!updated) throw new AppError(404, "Notification not found");
  return toDto(updated);
}

export async function markAllNotificationsRead(
  db: Db,
  recipientId: string,
  now = new Date(),
): Promise<{ updatedCount: number }> {
  const updated = await db
    .update(notifications)
    .set({ readAt: now })
    .where(and(eq(notifications.recipientId, recipientId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  return { updatedCount: updated.length };
}
