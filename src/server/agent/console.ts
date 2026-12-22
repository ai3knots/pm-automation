// What staff see of the voice agents: each call, and for an admin the switches and the record.
import { and, count, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  agentEvents,
  agentProposals,
  agentSessions,
  clients,
  projects,
  staffUsers,
} from "../../db/schema";
import {
  AGENT_TOOLS,
  type AgentEventDto,
  type AgentConsoleDto,
  type AgentSessionDetailDto,
  type AgentSessionDto,
} from "../../lib/agent";
import type { StaffDto } from "../../lib/domain";
import { getAutopilot } from "../ai/autopilot";
import { visibleLeadsWhere } from "../access";
import { AppError } from "../errors";
import { parseId } from "../validation";
import { listProposals } from "./proposals";
import { purgeTranscripts } from "./sessions";
import { agentsEnabled, type AgentEnv, listFlowSwitches } from "./settings";

const SESSIONS_SHOWN = 30;
const OTHER_SHOWN = 20;

const toEvent = (row: typeof agentEvents.$inferSelect): AgentEventDto => ({
  id: row.id,
  tool: row.tool,
  outcome: row.outcome,
  detail: row.detail,
  createdAt: row.createdAt.toISOString(),
});

async function listSessions(db: Db, where: SQL | undefined, now: Date): Promise<AgentSessionDto[]> {
  const rows = await db
    .select({
      session: agentSessions,
      bookTitle: projects.bookTitle,
      clientName: clients.name,
      startedBy: staffUsers.name,
    })
    .from(agentSessions)
    .innerJoin(projects, eq(agentSessions.projectId, projects.id))
    .innerJoin(clients, eq(agentSessions.clientId, clients.id))
    .leftJoin(staffUsers, eq(agentSessions.startedById, staffUsers.id))
    .where(where)
    .orderBy(desc(agentSessions.createdAt))
    .limit(SESSIONS_SHOWN);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.session.id);
  const calls = await db
    .select({ sessionId: agentEvents.sessionId, outcome: agentEvents.outcome, made: count() })
    .from(agentEvents)
    .where(and(inArray(agentEvents.sessionId, ids), inArray(agentEvents.tool, [...AGENT_TOOLS])))
    .groupBy(agentEvents.sessionId, agentEvents.outcome);
  const waiting = await db
    .select({ sessionId: agentProposals.sessionId, made: count() })
    .from(agentProposals)
    .where(and(inArray(agentProposals.sessionId, ids), eq(agentProposals.status, "pending")))
    .groupBy(agentProposals.sessionId);
  return rows.map(({ session, bookTitle, clientName, startedBy }) => {
    const own = calls.filter((c) => c.sessionId === session.id);
    return {
      id: session.id,
      flow: session.flow,
      mode: session.mode,
      projectId: session.projectId,
      bookTitle,
      clientId: session.clientId,
      clientName,
      startedBy,
      startedAt: session.createdAt.toISOString(),
      endedAt: session.endedAt?.toISOString() ?? null,
      endReason: session.endReason,
      live: !session.endedAt && session.expiresAt > now,
      verification: session.verification,
      calls: own.reduce((total, c) => total + c.made, 0),
      refused: own.find((c) => c.outcome === "refused")?.made ?? 0,
      pending: waiting.find((w) => w.sessionId === session.id)?.made ?? 0,
      hasTranscript: session.transcript !== null,
    };
  });
}

export async function getAgentConsole(
  db: Db,
  { env, now = new Date() }: { env?: AgentEnv; now?: Date } = {},
): Promise<AgentConsoleDto> {
  await purgeTranscripts(db, now);
  const other = await db
    .select()
    .from(agentEvents)
    .where(isNull(agentEvents.sessionId))
    .orderBy(desc(agentEvents.sequence))
    .limit(OTHER_SHOWN);
  return {
    serverEnabled: agentsEnabled(env),
    flows: await listFlowSwitches(db),
    sessions: await listSessions(db, undefined, now),
    autopilot: await getAutopilot(db),
    other: other.map(toEvent),
  };
}

export async function getSessionDetail(
  db: Db,
  staff: StaffDto,
  sessionId: string,
  now = new Date(),
): Promise<AgentSessionDetailDto> {
  await purgeTranscripts(db, now);
  const id = parseId(sessionId);
  const mayRead = await visibleLeadsWhere(db, staff, "client_comms.read");
  const [session] = await listSessions(db, and(eq(agentSessions.id, id), mayRead), now);
  if (!session) throw new AppError(404, "Call not found");
  const [{ transcript, report }] = await db
    .select({ transcript: agentSessions.transcript, report: agentSessions.report })
    .from(agentSessions)
    .where(eq(agentSessions.id, id));
  const events = await db
    .select()
    .from(agentEvents)
    .where(eq(agentEvents.sessionId, id))
    .orderBy(agentEvents.sequence);
  return {
    session,
    events: events.map(toEvent),
    proposals: await listProposals(db, staff, eq(agentProposals.sessionId, id)),
    transcript,
    report,
  };
}
