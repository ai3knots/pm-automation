// A conversation: bound to one project when it starts, working through a token
// that runs out, and ending once.
import { createHash, randomBytes } from "node:crypto";

import { and, eq, isNotNull, lt } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentEvents, agentSessions, projects } from "../../db/schema";
import type {
  AgentEndReason,
  AgentFlow,
  AgentMode,
  AgentVerification,
  TranscriptLine,
} from "../../lib/agent";
import type { StaffDto } from "../../lib/domain";
import { isAdmin } from "../../lib/roles";
import { redactTranscript } from "../../lib/screen";
import { hasRefused } from "../consent";
import { AppError } from "../errors";
import { parse, parseId, sessionChange, sessionStart } from "../validation";
import { type AgentEnv, requireFlowOn } from "./settings";

export const SESSION_MINUTES = 30;
export const TRANSCRIPT_DAYS = 30;

export type SessionRow = typeof agentSessions.$inferSelect;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

type NewSession = {
  projectId: string;
  flow: AgentFlow;
  mode: AgentMode;
  verification: AgentVerification;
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
      expiresAt: new Date(now.getTime() + SESSION_MINUTES * 60_000),
      createdAt: now,
    })
    .returning();
  return { session: row, token };
}

/**
 * An admin starts a call to try an agent out, standing in for the client. The
 * admin says who is calling, so there is nothing further to verify.
 */
export async function startSimulatedSession(
  db: Db,
  actor: StaffDto,
  input: unknown,
  { env, now }: { env?: AgentEnv; now?: Date } = {},
) {
  if (!isAdmin(actor.role)) throw new AppError(403, "Only an admin can start a simulated call");
  const { projectId, flow } = parse(sessionStart, input);
  await requireFlowOn(db, flow, env);
  await purgeTranscripts(db, now);
  return db.transaction(async (tx) => {
    const { session, token } = await createSession(tx, {
      projectId,
      flow,
      mode: "simulated",
      verification: "verified",
      startedById: actor.id,
      now,
    });
    if (await hasRefused(tx, session.clientId, "ai_calls")) {
      throw new AppError(409, "This client has said no to AI calls");
    }
    await tx.insert(agentEvents).values({
      sessionId: session.id,
      tool: "start_session",
      outcome: "allowed",
      detail: `Started by ${actor.name}`,
    });
    return { sessionId: session.id, token, expiresAt: session.expiresAt.toISOString() };
  });
}

export async function endSession(db: Db, sessionId: string, endReason: AgentEndReason, now = new Date()) {
  await db
    .update(agentSessions)
    .set({ endedAt: now, endReason })
    .where(eq(agentSessions.id, sessionId));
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
