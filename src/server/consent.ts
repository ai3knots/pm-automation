// What each client has agreed to about AI calls. Only ever added to: the latest
// answer of each kind is the one that holds.
import { desc, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { agentSessions, consentEvents, staffUsers } from "../db/schema";
import {
  type ClientConsentDto,
  CONSENT_KINDS,
  type ConsentEventDto,
  FLOW_LABELS,
} from "../lib/agent";
import type { StaffDto } from "../lib/domain";
import { getClient } from "./leads";
import { consentRecord, parse } from "./validation";

export async function getClientConsent(db: Db, clientId: string): Promise<ClientConsentDto> {
  const client = await getClient(db, clientId);
  const rows = await db
    .select({ event: consentEvents, staffName: staffUsers.name, flow: agentSessions.flow })
    .from(consentEvents)
    .leftJoin(staffUsers, eq(consentEvents.recordedById, staffUsers.id))
    .leftJoin(agentSessions, eq(consentEvents.sessionId, agentSessions.id))
    .where(eq(consentEvents.clientId, client.id))
    .orderBy(desc(consentEvents.sequence));
  const history: ConsentEventDto[] = rows.map(({ event, staffName, flow }) => ({
    id: event.id,
    kind: event.kind,
    granted: event.granted,
    method: event.method,
    evidence: event.evidence,
    recordedBy: flow ? `Voice agent, ${FLOW_LABELS[flow].toLowerCase()}` : (staffName ?? "System"),
    createdAt: event.createdAt.toISOString(),
  }));
  return {
    current: CONSENT_KINDS.map((kind) => ({
      kind,
      latest: history.find((e) => e.kind === kind) ?? null,
    })),
    history,
  };
}

/** Agent calls are made by an AI and written down, so a latest no to either rules them out. */
export async function hasOptedOut(db: Db, clientId: string) {
  const { current } = await getClientConsent(db, clientId);
  return current.some(
    (c) => (c.kind === "ai_calls" || c.kind === "recording") && c.latest?.granted === false,
  );
}

export async function recordConsent(db: Db, actor: StaffDto, clientId: string, input: unknown) {
  const values = parse(consentRecord, input);
  const client = await getClient(db, clientId);
  await db.insert(consentEvents).values({ ...values, clientId: client.id, recordedById: actor.id });
  return getClientConsent(db, client.id);
}
