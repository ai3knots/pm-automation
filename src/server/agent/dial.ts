// Placing queued calls, and taking in how they went. Runs in the worker, with nobody pressing a
// button, so every call passes the gate in ai/policy.ts at the moment it is due. How a call is
// actually made is passed in (see voice/dialer.ts), so none of this needs the voice platform.
import { and, asc, eq, isNull, lt } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentEvents, agentSessions, clients, projects, scheduledCalls } from "../../db/schema";
import type { AgentFlow, TranscriptLine } from "../../lib/agent";
import { CALL_LIMITS, DEFAULT_CALL_HOURS, nextCallWindow } from "../../lib/ai-calls";
import { FLOW_LABELS } from "../../lib/agent";
import { dateIn } from "../../lib/dates";
import { parseBusinessHours } from "../../lib/reminders";
import { callPreference } from "../call-preference";
import { logAiAction } from "../ai/autopilot";
import { gateCall } from "../ai/policy";
import { addSystemCard, projectPeople } from "../system-cards";
import { businessTimeZone } from "../time-zone";
import { recordAnalysis } from "./report";
import { endSession, startScheduledSession } from "./sessions";

type Env = Record<string, string | undefined>;
type Analysis = Parameters<typeof recordAnalysis>[2] & { durationSecs?: number };

/** A line open this briefly, with nobody heard, dropped as it connected. */
const DROPPED_SECONDS = 5;

/** The voice platform, as far as placing and following a call goes. */
export interface Dialer {
  /** What is stopping calls from being placed (not set up, tools unreachable), or null. */
  problem(): Promise<string | null>;
  /** Rings the number. Throws if the platform did not place the call. */
  place(call: { projectId: string; flow: AgentFlow; to: string; token: string }): Promise<{ conversationId: string | null }>;
  hungUp(conversationId: string): Promise<boolean>;
  /** The transcript and judgements of a finished call. Null: not ready yet. */
  analysis(conversationId: string): Promise<Analysis | null>;
}

const MAX_PER_ROUND = 3;

/** A call that dropped as it connected, with nobody heard, is tried once more this soon. */
export const DROPPED_RETRY_SECONDS = 45;

/** A card for the people on the book, when a call could not go or could not reach the client. */
async function tell(db: Db, projectId: string, title: string, description: string, now: Date) {
  const { pmId, amId, adminId } = await projectPeople(db, projectId);
  const ownerId = amId ?? pmId ?? adminId;
  if (!ownerId) return;
  await addSystemCard(
    db,
    {
      projectId,
      title,
      description,
      ownerId,
      memberIds: [pmId].filter((id): id is string => !!id),
      priority: "medium",
      dueDate: dateIn(businessTimeZone(), now),
    },
    now,
  );
}

async function clientOf(db: Db, projectId: string) {
  const [row] = await db
    .select({ name: clients.name, book: projects.bookTitle, zone: clients.timeZone })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, projectId));
  return row;
}

/** Queues the one retry after a voicemail, for the next business day's call hours. */
async function retryNextDay(db: Db, call: typeof scheduledCalls.$inferSelect, zone: string, now: Date, env: Env) {
  // A call a person approved is rung in the company's hours. One the AI queued keeps to the client's.
  const preference = call.approvedById ? null : await callPreference(db, call.projectId, env);
  const hours = preference?.hours ?? parseBusinessHours(env.CALL_HOURS || DEFAULT_CALL_HOURS);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const window = nextCallWindow(new Date(Date.parse(`${dateIn(zone, tomorrow)}T00:00:00Z`)), zone, hours, 30, preference?.days ?? null);
  if (!window) return false;
  const made = await db
    .insert(scheduledCalls)
    .values({
      projectId: call.projectId,
      flow: call.flow,
      attempt: call.attempt + 1,
      earliestAt: window.earliestAt,
      latestAt: window.latestAt,
      reason: "The second try, after a voicemail",
      approvedById: call.approvedById,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: scheduledCalls.id });
  return made.length > 0;
}

/** Whether anyone on the other end spoke. */
const reached = (transcript: TranscriptLine[] | null | undefined) =>
  !!transcript?.some((line) => line.speaker === "caller");

/** Follows the calls that were placed: takes in the transcript, and retries or reports a call that did not get through. */
export async function collectCalls(db: Db, dialer: Dialer, { now = new Date(), env = process.env }: { now?: Date; env?: Env } = {}) {
  const live = await db
    .select({ call: scheduledCalls, session: agentSessions })
    .from(scheduledCalls)
    .innerJoin(agentSessions, eq(scheduledCalls.sessionId, agentSessions.id))
    .where(eq(scheduledCalls.state, "placed"));
  const notes: string[] = [];
  for (const { call, session: first } of live) {
    let session = first;
    const conversation = session.platformConversationId;
    let analysis: Analysis | null = null;
    if (conversation && !session.report?.analysedAt) {
      if (await dialer.hungUp(conversation).catch(() => false)) {
        analysis = await dialer.analysis(conversation).catch(() => null);
        if (analysis) await recordAnalysis(db, session.id, analysis, now);
        else continue;
      }
    }
    [session] = await db.select().from(agentSessions).where(eq(agentSessions.id, session.id));
    const over = session.endedAt || analysis || session.report?.analysedAt || session.expiresAt <= now;
    if (!over) continue;
    if (!session.endedAt) await endSession(db, session.id, "stopped", now);

    const talked = reached(session.transcript ?? analysis?.transcript);
    const info = await clientOf(db, call.projectId);
    if (talked && session.endReason !== "voicemail") {
      await db.update(scheduledCalls).set({ state: "done", reason: "The client was reached", updatedAt: now }).where(eq(scheduledCalls.id, call.id));
      notes.push("finished a call");
      continue;
    }
    // Closed first: only one call of a kind may be live for a book, and the retry is a new one.
    await db.update(scheduledCalls).set({ state: "done", reason: "Not reached", updatedAt: now }).where(eq(scheduledCalls.id, call.id));
    // Picked up and gone again with nobody heard: the line dropped. One quick try, still in hours.
    const dropped =
      !session.connected &&
      session.endReason !== "voicemail" &&
      !talked &&
      analysis?.durationSecs !== undefined &&
      analysis.durationSecs <= DROPPED_SECONDS;
    const soon = new Date(now.getTime() + DROPPED_RETRY_SECONDS * 1000);
    if (dropped && call.attempt === 1 && soon < call.latestAt) {
      const made = await db
        .insert(scheduledCalls)
        .values({
          projectId: call.projectId,
          flow: call.flow,
          attempt: call.attempt + 1,
          earliestAt: soon,
          latestAt: call.latestAt,
          reason: "The call dropped as it connected; trying once more",
          approvedById: call.approvedById,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: scheduledCalls.id });
      if (made.length > 0) {
        notes.push("retrying a dropped call");
        continue;
      }
    }
    const retried = call.attempt < CALL_LIMITS.triesPerWeek && (await retryNextDay(db, call, info?.zone || businessTimeZone(), now, env));
    if (retried) {
      await db.update(scheduledCalls).set({ reason: "Not reached; one more try is queued" }).where(eq(scheduledCalls.id, call.id));
    }
    if (!retried && info) {
      await tell(db, call.projectId, `Could not reach ${info.name}: ${info.book}`, `The ${FLOW_LABELS[call.flow].toLowerCase()} did not get through after ${call.attempt} ${call.attempt === 1 ? "try" : "tries"}. Please follow up another way.`, now);
    }
    notes.push(retried ? "queued a retry" : "could not reach a client");
  }
  return notes;
}

/** Places the calls that are due and allowed. */
export async function placeDueCalls(db: Db, dialer: Dialer, { now = new Date(), env = process.env }: { now?: Date; env?: Env } = {}) {
  const due = await db
    .select()
    .from(scheduledCalls)
    .where(
      and(
        eq(scheduledCalls.state, "queued"),
        lt(scheduledCalls.earliestAt, new Date(now.getTime() + 1)),
        isNull(scheduledCalls.sessionId),
      ),
    )
    .orderBy(asc(scheduledCalls.earliestAt));
  const notes: string[] = [];
  let placed = 0;
  for (const call of due) {
    if (placed >= MAX_PER_ROUND) break;
    const verdict = await gateCall(db, call, { now, env });
    const info = await clientOf(db, call.projectId);
    const label = `${FLOW_LABELS[call.flow].toLowerCase()} for ${info?.book ?? "a book"}`;
    if (verdict.verdict === "wait") continue;
    if (verdict.verdict === "hold") {
      await db.update(scheduledCalls).set({ state: "held", reason: verdict.reasons.join("; "), updatedAt: now }).where(eq(scheduledCalls.id, call.id));
      await logAiAction(db, { projectId: call.projectId, kind: "call_queue", mode: "suggest", decision: "queued", summary: `Held a ${label}`, reason: verdict.reasons.join("; "), now });
      notes.push("held a call");
      continue;
    }
    if (verdict.verdict === "cancel") {
      await db.update(scheduledCalls).set({ state: "cancelled", reason: verdict.reasons.join("; "), updatedAt: now }).where(eq(scheduledCalls.id, call.id));
      await logAiAction(db, { projectId: call.projectId, kind: "call_queue", mode: "off", decision: "dropped", summary: `Cancelled a ${label}`, reason: verdict.reasons.join("; "), now });
      if (verdict.raise && info) {
        await tell(db, call.projectId, `A call could not go: ${info.book}`, `The ${FLOW_LABELS[call.flow].toLowerCase()} for ${info.name} was cancelled: ${verdict.reasons.join("; ")}.`, now);
      }
      notes.push("cancelled a call");
      continue;
    }

    const problem = await dialer.problem();
    if (problem) {
      notes.push(`calls are not set up: ${problem}`);
      break;
    }
    let started: Awaited<ReturnType<typeof startScheduledSession>> | null = null;
    try {
      started = await startScheduledSession(db, { projectId: call.projectId, flow: call.flow, approved: !!call.approvedById }, { env, now });
      const result = await dialer.place({ projectId: call.projectId, flow: call.flow, to: started.number, token: started.token });
      if (result.conversationId) {
        await db.update(agentSessions).set({ platformConversationId: result.conversationId }).where(eq(agentSessions.id, started.sessionId));
      }
      await db.update(scheduledCalls).set({ state: "placed", sessionId: started.sessionId, placedAt: now, reason: null, updatedAt: now }).where(eq(scheduledCalls.id, call.id));
      await logAiAction(db, { projectId: call.projectId, kind: "call_queue", mode: call.approvedById ? "suggest" : "auto", decision: "executed", summary: `Placed a ${label}`, payload: { callId: call.id, sessionId: started.sessionId }, now });
      placed += 1;
      notes.push("placed a call");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (started) {
        await endSession(db, started.sessionId, "stopped", now);
        await db.insert(agentEvents).values({ sessionId: started.sessionId, tool: "stop_session", outcome: "allowed", detail: "The call could not be placed" });
      }
      await db.update(scheduledCalls).set({ state: "failed", reason: message.slice(0, 300), updatedAt: now }).where(eq(scheduledCalls.id, call.id));
      await logAiAction(db, { projectId: call.projectId, kind: "call_queue", mode: "auto", decision: "failed", summary: `Could not place a ${label}`, reason: message, now });
      if (info) await tell(db, call.projectId, `A call could not be placed: ${info.book}`, `The ${FLOW_LABELS[call.flow].toLowerCase()} for ${info.name} failed: ${message}`, now);
      notes.push("a call failed");
    }
  }
  return notes;
}
