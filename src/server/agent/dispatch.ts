// The one way a tool is called. Checks who is asking and what they may do, runs
// it, and leaves a record whether it was allowed or refused.
import { count, eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentEvents, agentSessions } from "../../db/schema";
import { AGENT_TOOLS, type AgentToolName, FLOW_LIMITS, FLOW_TOOLS, PRE_VERIFY } from "../../lib/agent";
import { AppError } from "../errors";
import { refreshReport } from "./report";
import { type AgentServices, defaultServices } from "./services";
import { hashToken, type SessionRow } from "./sessions";
import { type AgentEnv, requireFlowOn } from "./settings";
import { TOOLS } from "./tools";

/**
 * An agent often saves and closes in one go, and the close can arrive first. So
 * what it wrote is still taken for a moment after it closed the record itself,
 * but never after staff stopped the call.
 */
export const LATE_SECONDS = 30;
const LATE: readonly string[] = [
  "log_call_note",
  "log_concern",
  "log_open_question",
  "schedule_callback",
  "log_discovery",
  "propose_checkpoint",
] satisfies AgentToolName[];

const stillWriting = (session: SessionRow, name: string, now: Date) =>
  (session.endReason === "completed" || session.endReason === "handed_over") &&
  LATE.includes(name) &&
  now.getTime() - session.endedAt!.getTime() <= LATE_SECONDS * 1000;

const isTool = (name: string): name is AgentToolName =>
  (AGENT_TOOLS as readonly string[]).includes(name);

/** Runs a tool and records that it ran. Callers must have made the checks. */
export async function performTool(
  db: Db,
  session: SessionRow,
  name: AgentToolName,
  input: unknown,
  now = new Date(),
  { root = db, services = defaultServices() }: { root?: Db; services?: AgentServices } = {},
) {
  const result = await TOOLS[name]({ db, root, session, now, services }, input);
  await db.insert(agentEvents).values({ sessionId: session.id, tool: name, outcome: "allowed" });
  return result;
}

async function permit(db: Db, session: SessionRow, name: string, env: AgentEnv | undefined, now: Date) {
  if (session.expiresAt <= now) throw new AppError(401, "That session has run out of time");
  if (session.endedAt && !stillWriting(session, name, now)) {
    throw new AppError(401, "That call has ended");
  }
  await requireFlowOn(db, session.flow, env);
  if (!isTool(name)) throw new AppError(404, "There is no such tool");
  if (!FLOW_TOOLS[session.flow].includes(name)) {
    throw new AppError(403, "This kind of call does not have that tool");
  }
  const [{ made }] = await db
    .select({ made: count() })
    .from(agentEvents)
    .where(eq(agentEvents.sessionId, session.id));
  if (made >= FLOW_LIMITS[session.flow].maxCalls) {
    throw new AppError(409, "This call has used all its tool calls");
  }
  if (PRE_VERIFY.includes(name)) return name;
  if (session.verification !== "verified") {
    throw new AppError(403, "The caller has not been verified");
  }
  return name;
}

/**
 * Ties the session to the first conversation that uses it, so that a token cannot
 * carry on into another one. Platforms that send no conversation ID are not tied.
 */
async function tie(db: Db, session: SessionRow, conversation: string | null | undefined) {
  if (!conversation || !/^[A-Za-z0-9_-]{4,100}$/.test(conversation)) return;
  if (session.platformConversationId === conversation) return;
  if (session.platformConversationId) {
    throw new AppError(409, "That session belongs to an earlier conversation");
  }
  await db
    .update(agentSessions)
    .set({ platformConversationId: conversation })
    .where(eq(agentSessions.id, session.id));
}

type Request = { token: string | null; tool: string; input: unknown; conversation?: string | null };

export async function callTool(
  db: Db,
  { token, tool, input, conversation }: Request,
  {
    env,
    now = new Date(),
    services = defaultServices(env as Record<string, string | undefined> | undefined),
  }: { env?: AgentEnv; now?: Date; services?: AgentServices } = {},
) {
  const [found] = token
    ? await db
        .select({ id: agentSessions.id })
        .from(agentSessions)
        .where(eq(agentSessions.tokenHash, hashToken(token)))
    : [];
  try {
    return await db.transaction(async (tx) => {
      if (!found) throw new AppError(401, "That session token is not valid");
      // Locked, so calls on one session cannot overtake one another. Not a key lock, so
      // background work can still record rows that point at this session meanwhile.
      const [session] = await tx
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, found.id))
        .for("no key update");
      const name = await permit(tx, session, tool, env, now);
      await tie(tx, session, conversation);
      const result = await performTool(tx, session, name, input, now, { root: db, services });
      // The write-up was made as the call closed, so it is made again with this in it.
      if (session.endedAt) await refreshReport(tx, session, now);
      return result;
    });
  } catch (error) {
    // Written after the rollback, so a refusal is kept though nothing else is.
    await db.insert(agentEvents).values({
      sessionId: found?.id ?? null,
      tool: isTool(tool) ? tool : "unknown",
      outcome: "refused",
      detail: error instanceof AppError ? error.message : "Something went wrong",
    });
    throw error;
  }
}
