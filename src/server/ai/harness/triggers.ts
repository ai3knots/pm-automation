// What happened on one book since the client's agent last looked.
import { and, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";

import type { Db } from "../../../db/client";
import { agentSessions, briefs, formResponses, staffUsers, tasks } from "../../../db/schema";
import { AUTOPILOT_LIMITS } from "../../../lib/ai-autopilot";
import { dateIn } from "../../../lib/dates";
import { businessTimeZone } from "../../time-zone";
import { autonomyFor } from "../autopilot";
import { callOptions, type CallOption } from "../calls";
import { candidatesFor, isProduction, loadOf, staffLoads } from "../staffing";

const RECENT_DAYS = 7;

export type BookTriggers = {
  hasTriggers: boolean;
  /** Changes when, and only when, something here does. */
  fingerprint: string;
  endedCalls: { id: string; flow: string; endedAt: string }[];
  assignableCardIds: { cardId: string; title: string; currentOwnerId: string }[];
  dueCallFlows: CallOption[];
  updatedCards: { id: string; title: string; stage: string; updatedAt: string }[];
  updatedBriefs: { type: string; status: string; updatedAt: string }[];
  newForms: { id: string; form: string; submittedAt: string }[];
};

export async function collectBookTriggers(
  db: Db,
  projectId: string,
  options: { since?: Date | null; now?: Date; env?: Record<string, string | undefined> } = {},
): Promise<BookTriggers> {
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  const since = options.since ?? null;
  const today = dateIn(businessTimeZone(), now);

  const sinceCalls = new Date(
    Math.max(
      now.getTime() - RECENT_DAYS * 86_400_000,
      since ? since.getTime() : 0,
    ),
  );
  const callRows = await db
    .select({ id: agentSessions.id, flow: agentSessions.flow, endedAt: agentSessions.endedAt })
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.projectId, projectId),
        eq(agentSessions.mode, "phone"),
        isNotNull(agentSessions.endedAt),
        isNotNull(agentSessions.transcript),
        gt(agentSessions.endedAt, sinceCalls),
      ),
    )
    .orderBy(desc(agentSessions.endedAt))
    .limit(3);
  const endedCalls = callRows.map((c) => ({
    id: c.id,
    flow: c.flow,
    endedAt: c.endedAt!.toISOString(),
  }));

  const assignableCardIds: { cardId: string; title: string; currentOwnerId: string }[] = [];
  if ((await autonomyFor(db, "assignment", projectId, env)).mode !== "off") {
    const loads = await staffLoads(db, today);
    const waiting = await db
      .select({ card: tasks, role: staffUsers.role })
      .from(tasks)
      .innerJoin(staffUsers, eq(tasks.assigneeId, staffUsers.id))
      .where(and(eq(tasks.projectId, projectId), inArray(tasks.stage, ["onboarded", "todo"])));
    for (const { card, role } of waiting) {
      if (!card.clientType) continue;
      const overloaded = loadOf(loads, card.assigneeId).openHours >= AUTOPILOT_LIMITS.workloadCeilingHours;
      if (isProduction(role) && !overloaded) continue;
      const candidates = await candidatesFor(db, card, loads);
      if (candidates.length > 0) {
        assignableCardIds.push({ cardId: card.id, title: card.title, currentOwnerId: card.assigneeId });
      }
    }
  }

  const dueCallFlows =
    (await autonomyFor(db, "call_queue", projectId, env)).mode !== "off"
      ? await callOptions(db, projectId, now, env)
      : [];

  const sinceActivity = since ?? new Date(now.getTime() - 24 * 3_600_000);

  const updatedCardsRows = await db
    .select({ id: tasks.id, title: tasks.title, stage: tasks.stage, updatedAt: tasks.updatedAt })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), gt(tasks.updatedAt, sinceActivity)))
    .orderBy(desc(tasks.updatedAt))
    .limit(10);
  const updatedCards = updatedCardsRows.map((t) => ({
    id: t.id,
    title: t.title,
    stage: t.stage,
    updatedAt: t.updatedAt.toISOString(),
  }));

  const updatedBriefsRows = await db
    .select({ type: briefs.type, status: briefs.status, updatedAt: briefs.updatedAt })
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), gt(briefs.updatedAt, sinceActivity)))
    .limit(5);
  const updatedBriefs = updatedBriefsRows.map((b) => ({
    type: b.type,
    status: b.status,
    updatedAt: b.updatedAt.toISOString(),
  }));

  const newFormsRows = await db
    .select({ id: formResponses.id, form: formResponses.form, submittedAt: formResponses.submittedAt })
    .from(formResponses)
    .where(and(eq(formResponses.projectId, projectId), gt(formResponses.submittedAt, sinceActivity)))
    .limit(5);
  const newForms = newFormsRows.map((f) => ({
    id: f.id,
    form: f.form,
    submittedAt: f.submittedAt.toISOString(),
  }));

  const hasTriggers =
    endedCalls.length > 0 ||
    assignableCardIds.length > 0 ||
    dueCallFlows.length > 0 ||
    updatedCards.length > 0 ||
    updatedBriefs.length > 0 ||
    newForms.length > 0;

  const fingerprint = JSON.stringify([
    endedCalls.map((c) => c.id),
    assignableCardIds.map((a) => `${a.cardId}:${a.currentOwnerId}`),
    dueCallFlows.map((d) => d.flow),
    updatedCards.map((c) => `${c.id}:${c.updatedAt}`),
    updatedBriefs.map((b) => `${b.type}:${b.updatedAt}`),
    newForms.map((f) => f.id),
  ]);

  return {
    hasTriggers,
    fingerprint,
    endedCalls,
    assignableCardIds,
    dueCallFlows,
    updatedCards,
    updatedBriefs,
    newForms,
  };
}
