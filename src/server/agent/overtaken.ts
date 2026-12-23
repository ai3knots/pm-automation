// A queued call stops being needed once the client has been reached some other way: a person
// rang them, or June did, or what the call was for has since been done. The gate asks this just
// before it rings, and a finished call asks it of every call still waiting, so a stale one is
// cancelled at once rather than hanging in the list until its hour comes.
import { and, eq, gt, inArray, isNull, ne, or } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentSessions, projects, scheduledCalls } from "../../db/schema";
import { FLOW_LABELS } from "../../lib/agent";
import { briefCallNeeded, missingQuestions } from "./questions";

/** Calls that reached the client and so count as having made the call. */
export const REACHED_ENDS = ["completed", "handed_over"] as const;

/**
 * Why a queued call is no longer needed, or null: a call reached the client after it was
 * queued (a person placed it by hand, say), or what it was for has been done since. A call
 * that was already under way when this one was queued counts too, once it has ended.
 */
export async function callOvertaken(
  db: Db,
  call: Pick<typeof scheduledCalls.$inferSelect, "projectId" | "flow" | "createdAt" | "sessionId" | "approvedById">,
  clientId: string,
) {
  const [reached] = await db
    .select({ id: agentSessions.id })
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.clientId, clientId),
        eq(agentSessions.mode, "phone"),
        eq(agentSessions.connected, true),
        // Begun after the call was queued, or finished after it: a call queued while another
        // was running is not a second call the client needs.
        or(gt(agentSessions.createdAt, call.createdAt), gt(agentSessions.endedAt, call.createdAt)),
        // Any call tells a client where things stand; otherwise the same kind, or the all-in-one call.
        call.flow === "status_update" ? undefined : inArray(agentSessions.flow, [call.flow, "all_in_one"]),
        call.sessionId ? ne(agentSessions.id, call.sessionId) : undefined,
      ),
    )
    .limit(1);
  if (reached) return "The client was reached by another call after this one was queued";
  if (call.flow === "welcome_call") {
    const [welcomed] = await db
      .select({ id: agentSessions.id })
      .from(agentSessions)
      .where(
        and(
          eq(agentSessions.projectId, call.projectId),
          eq(agentSessions.mode, "phone"),
          inArray(agentSessions.flow, ["welcome_call", "all_in_one"]),
          inArray(agentSessions.endReason, [...REACHED_ENDS]),
        ),
      )
      .limit(1);
    if (welcomed) return "The welcome call has already happened";
  }
  if (call.flow === "brief_gathering") {
    if ((await missingQuestions(db, call.projectId)).remaining === 0) return "There are no brief questions left to ask";
    // Someone who approved the call may still want the optional questions asked.
    if (!call.approvedById && !(await briefCallNeeded(db, call.projectId))) {
      return "Every form is in, with the answers the team needs";
    }
  }
  return null;
}

/**
 * Called when a call that reached the client has ended: cancels every call still waiting for
 * that client that this one has made unnecessary. Calls already ringing are left alone.
 */
export async function cancelOvertakenCalls(db: Db, sessionId: string, now = new Date()) {
  const [session] = await db.select().from(agentSessions).where(eq(agentSessions.id, sessionId));
  if (!session || session.mode !== "phone" || !session.connected || !session.clientId) return [];
  if (!session.endReason || !(REACHED_ENDS as readonly string[]).includes(session.endReason)) return [];

  const waiting = await db
    .select({ call: scheduledCalls, bookTitle: projects.bookTitle })
    .from(scheduledCalls)
    .innerJoin(projects, eq(scheduledCalls.projectId, projects.id))
    .where(
      and(
        eq(projects.clientId, session.clientId),
        inArray(scheduledCalls.state, ["queued", "held"]),
        isNull(scheduledCalls.sessionId),
      ),
    );
  const cancelled: string[] = [];
  for (const { call, bookTitle } of waiting) {
    const why = await callOvertaken(db, call, session.clientId);
    if (!why) continue;
    const done = await db
      .update(scheduledCalls)
      .set({ state: "cancelled", reason: why, updatedAt: now })
      .where(and(eq(scheduledCalls.id, call.id), inArray(scheduledCalls.state, ["queued", "held"])))
      .returning({ id: scheduledCalls.id });
    if (done.length === 0) continue;
    cancelled.push(call.id);
    // Loaded here because the autopilot module reaches back into the sessions this is called from.
    const { logAiAction } = await import("../ai/autopilot");
    await logAiAction(db, {
      projectId: call.projectId,
      kind: "call_queue",
      mode: "off",
      decision: "dropped",
      summary: `Cancelled a ${FLOW_LABELS[call.flow].toLowerCase()} for ${bookTitle}`,
      reason: why,
      now,
    });
  }
  return cancelled;
}
