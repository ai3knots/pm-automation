// Which calls could be queued for a book right now, and why. Decided in code, not by the AI.
import { and, desc, eq, gte, inArray, isNotNull, like, ne } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentSessions, emails, projects, scheduledCalls } from "../../db/schema";
import { AGENT_FLOWS, type AgentFlow } from "../../lib/agent";
import { CALL_LIMITS, CANCELLED_BY } from "../../lib/ai-calls";
import { dateIn } from "../../lib/dates";
import { businessDaysSince } from "../../lib/reminders";
import { briefCallNeeded } from "../agent/questions";
import { callReadiness } from "../agent/readiness";
import { type AgentEnv, requireFlowOn } from "../agent/settings";
import { businessTimeZone } from "../time-zone";

type Env = Record<string, string | undefined>;
const REACHED = ["completed", "handed_over"] as const;

export type CallOption = { flow: AgentFlow; why: string };

/** The kinds of call that could be queued for this book right now, and why each is due. Decided in code. */
export async function callOptions(db: Db, projectId: string, now: Date, env: Env = process.env): Promise<CallOption[]> {
  const [book] = await db
    .select({ state: projects.state, clientId: projects.clientId, createdAt: projects.createdAt })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!book || book.state !== "active") return [];
  const zone = businessTimeZone();
  const today = dateIn(zone, now);

  const reachedCalls = await db
    .select({ flow: agentSessions.flow, at: agentSessions.endedAt })
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.projectId, projectId),
        eq(agentSessions.mode, "phone"),
        isNotNull(agentSessions.endedAt),
        inArray(agentSessions.endReason, [...REACHED]),
      ),
    )
    .orderBy(desc(agentSessions.endedAt));
  const welcomeDone = reachedCalls.some((c) => c.flow === "welcome_call");
  const lastCall = reachedCalls[0]?.at ?? null;

  const week = new Date(now.getTime() - 7 * 86_400_000);
  const recent = await db
    .select({ flow: scheduledCalls.flow, state: scheduledCalls.state })
    .from(scheduledCalls)
    .where(and(eq(scheduledCalls.projectId, projectId), gte(scheduledCalls.createdAt, week), ne(scheduledCalls.state, "cancelled")));

  // A person said no to these. The AI does not ask for a brief call again, and a status call only once
  // the usual time between them has passed. Anyone can still schedule one by hand.
  const declined = await db
    .select({ flow: scheduledCalls.flow, at: scheduledCalls.updatedAt })
    .from(scheduledCalls)
    .where(
      and(
        eq(scheduledCalls.projectId, projectId),
        eq(scheduledCalls.state, "cancelled"),
        like(scheduledCalls.reason, `${CANCELLED_BY}%`),
      ),
    );
  const quiet = now.getTime() - CALL_LIMITS.statusEveryDays * 86_400_000;
  const saidNo = (flow: AgentFlow) =>
    declined.some((c) => c.flow === flow && (flow === "brief_gathering" || c.at.getTime() > quiet));

  // The client's last email that nobody has answered.
  const [lastIn] = await db
    .select({ at: emails.occurredAt })
    .from(emails)
    .where(and(eq(emails.projectId, projectId), eq(emails.state, "received"), eq(emails.automatic, false), eq(emails.senderVerified, true)))
    .orderBy(desc(emails.occurredAt))
    .limit(1);
  const [lastOut] = await db
    .select({ at: emails.occurredAt })
    .from(emails)
    .where(and(eq(emails.projectId, projectId), eq(emails.state, "sent")))
    .orderBy(desc(emails.occurredAt))
    .limit(1);
  const unanswered =
    !!lastIn &&
    (!lastOut || lastOut.at < lastIn.at) &&
    businessDaysSince(dateIn(zone, lastIn.at), today) >= CALL_LIMITS.unansweredBusinessDays;

  const due: Record<AgentFlow, string | null> = {
    // The PM and the team decide the welcome call, from the project's calls panel. The AI never plans it.
    welcome_call: null,
    brief_gathering:
      welcomeDone && (await briefCallNeeded(db, projectId))
        ? "A brief form is still out, or came back without an answer the team needs"
        : null,
    status_update: unanswered
      ? "The client’s email has gone unanswered"
      : (lastCall
            ? now.getTime() - lastCall.getTime() >= CALL_LIMITS.statusEveryDays * 86_400_000
            : now.getTime() - book.createdAt.getTime() >= CALL_LIMITS.statusEveryDays * 86_400_000)
        ? `No call for ${CALL_LIMITS.statusEveryDays} days or more`
        : null,
    // Not planned by the AI yet: placed by a person while it is being tried out.
    all_in_one: null,
  };

  const options: CallOption[] = [];
  for (const flow of AGENT_FLOWS) {
    const why = due[flow];
    if (!why || saidNo(flow)) continue;
    if (recent.some((r) => r.flow === flow && ["queued", "held", "placed"].includes(r.state))) continue;
    if (recent.filter((r) => r.flow === flow).length >= CALL_LIMITS.triesPerWeek) continue;
    try {
      await requireFlowOn(db, flow, env as AgentEnv);
    } catch {
      continue;
    }
    if (!(await callReadiness(db, projectId, flow)).ready) continue;
    options.push({ flow, why });
  }
  return options;
}
