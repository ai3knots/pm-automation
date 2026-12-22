// Who may use the chat about a client.
import { and, eq } from "drizzle-orm";

import type { Db } from "../../../db/client";
import { clients } from "../../../db/schema";
import type { StaffDto } from "../../../lib/domain";
import type { Actor } from "../../../lib/rbac";
import { ensureActor, visibleLeadsWhere } from "../../access";
import { AppError } from "../../errors";
import { parseId } from "../../validation";

export async function assertClientAuditAccess(
  db: Db,
  actorOrDto: Actor | StaffDto,
  clientId: string,
): Promise<{ actor: Actor; client: { id: string; name: string } }> {
  const actor = await ensureActor(db, actorOrDto);
  const id = parseId(clientId);
  const [exists] = await db.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.id, id));
  if (!exists) throw new AppError(404, "Client not found");

  const leadVisibility = await visibleLeadsWhere(db, actor, "client_comms.read");
  const [visible] = await db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(leadVisibility ? and(eq(clients.id, id), leadVisibility) : eq(clients.id, id));

  if (!visible) {
    throw new AppError(403, "Your role does not have access to this client");
  }
  return { actor, client: visible };
}
