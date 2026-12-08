// The switches. Voice agents work only if the server has them switched on and an
// admin has switched on that kind of call. Both start off.
import { eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentEvents, agentFlows, staffUsers } from "../../db/schema";
import { AGENT_FLOWS, type AgentFlow, FLOW_CALLS, type FlowSwitchDto } from "../../lib/agent";
import type { StaffDto } from "../../lib/domain";
import { isAdmin } from "../../lib/roles";
import { AppError } from "../errors";
import { flowSwitch, parse } from "../validation";

export type AgentEnv = {
  AGENTS_ENABLED?: string;
  AGENT_PLATFORM_SECRET?: string;
  CALL_ALLOWLIST?: string;
};

export const agentsEnabled = (env: AgentEnv = process.env as AgentEnv) =>
  env.AGENTS_ENABLED === "true";

export async function listFlowSwitches(db: Db): Promise<FlowSwitchDto[]> {
  const rows = await db
    .select({ row: agentFlows, updatedBy: staffUsers.name })
    .from(agentFlows)
    .innerJoin(staffUsers, eq(agentFlows.updatedById, staffUsers.id));
  return AGENT_FLOWS.map((flow) => {
    const found = rows.find((r) => r.row.flow === flow);
    return {
      flow,
      enabled: found?.row.enabled ?? false,
      updatedBy: found?.updatedBy ?? null,
      updatedAt: found?.row.updatedAt.toISOString() ?? null,
    };
  });
}

/** Throws unless this kind of call may happen right now. */
export async function requireFlowOn(db: Db, flow: AgentFlow, env?: AgentEnv) {
  if (!agentsEnabled(env)) throw new AppError(403, "Voice agents are switched off");
  const [row] = await db.select().from(agentFlows).where(eq(agentFlows.flow, flow));
  if (!row?.enabled) {
    throw new AppError(403, `${FLOW_CALLS[flow]} are switched off`);
  }
}

export function parseFlow(flow: string): AgentFlow {
  if (!(AGENT_FLOWS as readonly string[]).includes(flow)) {
    throw new AppError(404, "Unknown kind of call");
  }
  return flow as AgentFlow;
}

export async function setFlowSwitch(db: Db, actor: StaffDto, name: string, input: unknown) {
  if (!isAdmin(actor.role)) throw new AppError(403, "Only an admin can switch calls on or off");
  const flow = parseFlow(name);
  const { enabled } = parse(flowSwitch, input);
  return db.transaction(async (tx) => {
    const next = { enabled, updatedById: actor.id, updatedAt: new Date() };
    await tx
      .insert(agentFlows)
      .values({ flow, ...next })
      .onConflictDoUpdate({ target: agentFlows.flow, set: next });
    await tx.insert(agentEvents).values({
      tool: "flow_switch",
      outcome: "allowed",
      detail: `${FLOW_CALLS[flow]} switched ${enabled ? "on" : "off"} by ${actor.name}`,
    });
    return listFlowSwitches(tx);
  });
}
