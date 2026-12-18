// A conversation: bound to one project when it starts, working through a token
// that runs out, and ending once.
import { createHash, randomBytes } from "node:crypto";

import { and, eq, isNotNull, lt } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentEvents, agentSessions, clients, projectAccountManagers, projects } from "../../db/schema";
import {
  type AgentEndReason,
  type AgentFlow,
  type AgentMode,
  type AgentVerification,
  FLOW_LIMITS,
  type TranscriptLine,
} from "../../lib/agent";
import type { StaffDto } from "../../lib/domain";
import type { CallDirection } from "../../lib/june";
import { isAdmin } from "../../lib/roles";
import { redactTranscript } from "../../lib/screen";
import { AppError } from "../errors";
import { parse, parseId, sessionChange, sessionStart } from "../validation";
import { cancelOvertakenCalls } from "./overtaken";
import { callReadiness } from "./readiness";
import { buildReport } from "./report";
import { type AgentEnv, requireFlowOn } from "./settings";

export const TRANSCRIPT_DAYS = 30;

export type SessionRow = typeof agentSessions.$inferSelect;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

type NewSession = {
  projectId: string;
  flow: AgentFlow;
  mode: AgentMode;
  verification: AgentVerification;
  direction?: CallDirection;
  callerNumber?: string | null;
  startedById?: string | null;
  now?: Date;
};

/** Writes a session and hands back its token, which is not kept. Checks no switches. */
export async function createSession(db: Db, values: NewSession) {
  const { projectId, now = new Date(), ...session } = values;
  const [project] = await db
    .select({ id: projects.id, clientId: projects.clientId, state: projects.state })
    .from(projects)
    .where(eq(projects.id, parseId(projectId)));
  if (!project) throw new AppError(404, "Project not found");
  if (project.state === "cancelled") throw new AppError(409, "That project is cancelled");

  const token = randomBytes(32).toString("base64url");
  const [row] = await db
    .insert(agentSessions)
    .values({
      ...session,
      projectId: project.id,
      clientId: project.clientId,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + FLOW_LIMITS[session.flow].sessionMinutes * 60_000),
      createdAt: now,
    })
    .returning();
  return { session: row, token };
}

type StartOptions = { env?: AgentEnv; now?: Date };

/** An admin, or the project's own PM or one of its account managers, may place a call about it. */
export async function mayPlaceCall(db: Db, actor: StaffDto, projectId: string) {
  if (isAdmin(actor.role)) return true;
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) return false;
  if (project.pmId === actor.id || project.amId === actor.id) return true;
  const [other] = await db
    .select({ staffId: projectAccountManagers.staffId })
    .from(projectAccountManagers)
    .where(and(eq(projectAccountManagers.projectId, projectId), eq(projectAccountManagers.staffId, actor.id)));
  return other !== undefined;
}

/**
 * Staff start a call to try an agent out, standing in for the client. They say
 * who is calling, so there is nothing further to verify.
 */
export async function startSimulatedSession(
  db: Db,
  actor: StaffDto,
  input: unknown,
  options: StartOptions = {},
) {
  const { projectId } = parse(sessionStart, input);
  if (!(await mayPlaceCall(db, actor, projectId))) {
    throw new AppError(403, "Only an admin or the project's PM or account manager can start a simulated call");
  }
  return startSession(db, actor, input, "simulated", options);
}

const dialled = (phone: string) => phone.replace(/[\s().-]/g, "");

const allowed = (env: AgentEnv) => (env.CALL_ALLOWLIST ?? "").split(",").map(dialled).filter(Boolean);

/** While testing, CALL_ALLOWLIST names the only numbers that may be rung. Blank: any. For a person placing a call. */
export function mayRing(number: string, env: AgentEnv = process.env as AgentEnv) {
  const listed = allowed(env);
  return listed.length === 0 || listed.includes(dialled(number));
}

/** For a call nobody pressed a button for. A blank list allows no one. */
export function mayAutoRing(number: string, env: AgentEnv = process.env as AgentEnv) {
  return allowed(env).includes(dialled(number));
}

/**
 * An admin, or the project's PM or account manager, has an agent ring a client. Only the number on the client's record can
 * be rung, and it has to be given again, so that nobody is called by a slip. The
 * agent asks whoever answers whether they are the client, and nothing more.
 */
export async function startPhoneSession(
  db: Db,
  actor: StaffDto,
  input: unknown,
  to: string,
  options: StartOptions = {},
) {
  const { projectId } = parse(sessionStart, input);
  if (!(await mayPlaceCall(db, actor, projectId))) {
    throw new AppError(403, "Only an admin or the project's PM or account manager can place a call");
  }
  const number = dialled(to);
  if (!/^\+[1-9]\d{7,14}$/.test(number)) {
    throw new AppError(400, "Give the number with its country code, such as +12025550123");
  }
  const [client] = await db
    .select({ name: clients.name, phone: clients.phone })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, projectId));
  if (!client) throw new AppError(404, "Project not found");
  if (!client.phone || dialled(client.phone) !== number) {
    throw new AppError(409, `That is not the number on ${client.name}’s record`);
  }
  if (!mayRing(number, options.env)) {
    throw new AppError(403, "That number is not on CALL_ALLOWLIST, so it cannot be rung");
  }
  return { ...(await startSession(db, actor, input, "phone", options)), number };
}

/**
 * The call scheduler rings the number on the client's own record, with nobody pressing a button.
 * A blank CALL_ALLOWLIST allows no one, unless an admin released this call (`approved`).
 */
export async function startScheduledSession(
  db: Db,
  input: { projectId: string; flow: AgentFlow; approved: boolean },
  options: StartOptions = {},
) {
  const [client] = await db
    .select({ name: clients.name, phone: clients.phone })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, parseId(input.projectId)));
  if (!client) throw new AppError(404, "Project not found");
  if (!client.phone) throw new AppError(409, `There is no number on ${client.name}’s record`);
  const number = dialled(client.phone);
  if (!/^\+[1-9]\d{7,14}$/.test(number)) throw new AppError(409, "The number on record has no country code");
  const env = options.env ?? (process.env as AgentEnv);
  if (!(input.approved ? mayRing(number, env) : mayAutoRing(number, env))) {
    throw new AppError(403, "That number is not on CALL_ALLOWLIST, so it cannot be rung");
  }
  const started = await startSession(db, null, { projectId: input.projectId, flow: input.flow }, "phone", options);
  return { ...started, number };
}

/** Checks the switches and readiness, then writes the session. */
async function startSession(
  db: Db,
  actor: StaffDto | null,
  input: unknown,
  mode: AgentMode,
  { env, now }: StartOptions,
) {
  const { projectId, flow } = parse(sessionStart, input);
  await requireFlowOn(db, flow, env);
  await purgeTranscripts(db, now);
  return db.transaction(async (tx) => {
    const { session, token } = await createSession(tx, {
      projectId,
      flow,
      mode,
      // June asks whoever answers whether it is the client before she says anything about the
      // book: that answer is what verifies an all-in-one call. The others were verified by
      // whoever placed them.
      verification: flow === "all_in_one" ? "pending" : "verified",
      startedById: actor?.id ?? null,
      now,
    });
    // Refusing here undoes the session just made.
    const { checks } = await callReadiness(tx, session.projectId, flow);
    const missing = checks.filter((c) => !c.ok).map((c) => c.detail);
    if (missing.length > 0) throw new AppError(409, `This call cannot start. ${missing.join(". ")}`);
    await tx.insert(agentEvents).values({
      sessionId: session.id,
      tool: "start_session",
      outcome: "allowed",
      detail:
        mode === "phone"
          ? `Phone call placed by ${actor?.name ?? "the call scheduler"}`
          : `Started by ${actor?.name ?? "the call scheduler"}`,
    });
    return { sessionId: session.id, token, expiresAt: session.expiresAt.toISOString() };
  });
}

export async function endSession(db: Db, sessionId: string, endReason: AgentEndReason, now = new Date()) {
  await db
    .update(agentSessions)
    .set({ endedAt: now, endReason })
    .where(eq(agentSessions.id, sessionId));
  // A call that reached the client makes the calls still waiting for them unnecessary.
  if (endReason === "completed" || endReason === "handed_over") await cancelOvertakenCalls(db, sessionId, now);
}

/** Keeps what was said on a call, with anything never to be stored taken out. */
export async function saveTranscript(db: Db, sessionId: string, lines: TranscriptLine[]) {
  await db
    .update(agentSessions)
    .set({ transcript: redactTranscript(lines) })
    .where(eq(agentSessions.id, parseId(sessionId)));
}

/** Removes transcripts older than they are allowed to be. */
export async function purgeTranscripts(db: Db, now = new Date()) {
  const oldest = new Date(now.getTime() - TRANSCRIPT_DAYS * 24 * 60 * 60_000);
  await db
    .update(agentSessions)
    .set({ transcript: null })
    .where(and(isNotNull(agentSessions.transcript), lt(agentSessions.createdAt, oldest)));
}

/** A staff member stops a call, or removes its transcript. */
export async function changeSession(db: Db, actor: StaffDto, sessionId: string, input: unknown) {
  const { action } = parse(sessionChange, input);
  return db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(agentSessions)
      .where(eq(agentSessions.id, parseId(sessionId)))
      .for("update");
    if (!session) throw new AppError(404, "Call not found");
    if (action === "stop") {
      if (session.endedAt) throw new AppError(409, "That call has already ended");
      await endSession(tx, session.id, "stopped");
      const [used] = await tx
        .select({ id: agentEvents.id })
        .from(agentEvents)
        .where(and(eq(agentEvents.sessionId, session.id), eq(agentEvents.tool, "get_status")))
        .limit(1);
      // A call that got going is still written up.
      if (used || session.connected) await buildReport(tx, session, new Date());
    } else {
      if (!session.transcript) throw new AppError(409, "There is no transcript to delete");
      await tx.update(agentSessions).set({ transcript: null }).where(eq(agentSessions.id, session.id));
    }
    await tx.insert(agentEvents).values({
      sessionId: session.id,
      tool: action === "stop" ? "stop_session" : "delete_transcript",
      outcome: "allowed",
      detail: `By ${actor.name}`,
    });
    return { id: session.id };
  });
}
