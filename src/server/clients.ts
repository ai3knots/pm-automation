import { asc, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { clients } from "../db/schema";
import type { ClientDto } from "../lib/domain";
import { AppError } from "./errors";
import { clientCreate, clientUpdate, parse, parseId } from "./validation";

function toDto(row: typeof clients.$inferSelect): ClientDto {
  const { id, name, email, phone, preferredChannel, timeZone, updatedAt } = row;
  return { id, name, email, phone, preferredChannel, timeZone, updatedAt: updatedAt.toISOString() };
}

export async function listClients(db: Db) {
  const rows = await db.select().from(clients).orderBy(asc(clients.name));
  return rows.map(toDto);
}

export async function getClient(db: Db, id: string) {
  const [row] = await db.select().from(clients).where(eq(clients.id, parseId(id)));
  if (!row) throw new AppError(404, "Client not found");
  return toDto(row);
}

export async function createClient(db: Db, input: unknown) {
  const [row] = await db.insert(clients).values(parse(clientCreate, input)).returning();
  return toDto(row);
}

export async function updateClient(db: Db, id: string, input: unknown) {
  const values = parse(clientUpdate, input);
  if (Object.values(values).every((v) => v === undefined)) return getClient(db, id);
  const [row] = await db.update(clients).set(values).where(eq(clients.id, parseId(id))).returning();
  if (!row) throw new AppError(404, "Client not found");
  return toDto(row);
}
