// "Do not call": while it is on, the voice agent does not call this client. Staff
// switch it either way. The agent can only switch it on, when the client asks.
import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { agentSessions, clients, leadEvents, staffUsers } from "../db/schema";
import type { DoNotCallDto } from "../lib/agent";
import { FLOW_LABELS } from "../lib/agent";
import type { StaffDto } from "../lib/domain";
import { getClient } from "./leads";
import { doNotCallChange, parse } from "./validation";

export async function getDoNotCall(db: Db, clientId: string): Promise<DoNotCallDto> {
  const client = await getClient(db, clientId);
  const [row] = await db
    .select({ since: clients.doNotCallAt, staff: staffUsers.name, flow: agentSessions.flow })
    .from(clients)
    .leftJoin(staffUsers, eq(clients.doNotCallById, staffUsers.id))
    .leftJoin(agentSessions, eq(clients.doNotCallSessionId, agentSessions.id))
    .where(eq(clients.id, client.id));
  return {
    on: row.since !== null,
    since: row.since?.toISOString() ?? null,
    by: row.since
      ? row.flow
        ? `the client, on a ${FLOW_LABELS[row.flow].toLowerCase().replace(/ call$/, "")} call`
        : row.staff
      : null,
  };
}

export async function setDoNotCall(db: Db, actor: StaffDto, clientId: string, input: unknown) {
  const { on } = parse(doNotCallChange, input);
  return db.transaction(async (tx) => {
    const current = await getDoNotCall(tx, clientId);
    if (current.on === on) return current;
    await tx
      .update(clients)
      .set({
        doNotCallAt: on ? new Date() : null,
        doNotCallById: on ? actor.id : null,
        doNotCallSessionId: null,
        updatedAt: new Date(),
      })
      .where(eq(clients.id, clientId));
    await tx.insert(leadEvents).values({
      clientId,
      actorId: actor.id,
      kind: "updated",
      summary: `Do not call switched ${on ? "on" : "off"}`,
    });
    return getDoNotCall(tx, clientId);
  });
}
