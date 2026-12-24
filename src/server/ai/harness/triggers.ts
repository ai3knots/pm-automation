// What happened on one book since the client's agent last looked.
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";

import type { Db } from "../../../db/client";
import {
  agentProposals,
  agentSessions,
  briefs,
  comments,
  erpLinks,
  fileChecks,
  formResponses,
  handoffs,
  scheduledCalls,
  staffUsers,
  tasks,
} from "../../../db/schema";
import { AUTOPILOT_LIMITS } from "../../../lib/ai-autopilot";
import { plainText } from "../../../lib/comment-doc";
import { dateIn } from "../../../lib/dates";
import { redactText } from "../../../lib/screen";
import { editsMade } from "../../agent/proposal-edits";
import { proposalTitle } from "../../agent/proposal-titles";
import { businessTimeZone } from "../../time-zone";
import { autonomyFor } from "../autopilot";
import { callOptions, type CallOption } from "../calls";
import { lastChecks } from "../file-checks";
import { loggedCalls } from "../reported-calls";
import { handoffOpen } from "../policy";
import { problemsIn } from "../../../lib/file-checks";
import { roadmapReady } from "../roadmap";
import { candidatesFor, isProduction, loadOf, staffLoads } from "../staffing";

export const RECENT_DAYS = 7;
/**
 * How long comments, decisions and handoff edits wait before they wake the agent by
 * themselves, so several made one after another cost one run. Anything else that wakes it
 * takes them along at once.
 */
export const SETTLE_MS = 10 * 60 * 1000;
const COMMENT_CHARS = 600;

export type BookTriggers = {
  hasTriggers: boolean;
  /** False while all there is are comments, decisions or handoff edits only just made. */
  wakes: boolean;
  /** Changes when, and only when, something here does. */
  fingerprint: string;
  endedCalls: { id: string; flow: string; endedAt: string }[];
  assignableCardIds: { cardId: string; title: string; currentOwnerId: string }[];
  dueCallFlows: CallOption[];
  /** Client work that can now be dated and is in no roadmap yet. */
  roadmap: Awaited<ReturnType<typeof roadmapReady>>;
  updatedCards: { id: string; title: string; stage: string; updatedAt: string }[];
  updatedBriefs: { type: string; status: string; updatedAt: string }[];
  newForms: { id: string; form: string; submittedAt: string }[];
  /** Written by people. The AI's own comments never count. */
  newComments: { id: string; cardId: string; card: string; by: string | null; at: string; text: string; callLoggedHere?: string }[];
  /** What people did with suggestions. One the CRM withdrew by itself is no decision. */
  decisions: {
    id: string;
    suggestion: string;
    outcome: "approved" | "rejected";
    by: string | null;
    at: string;
    /** Why it was rejected, in their words. */
    reason?: string;
    /** What they changed before approving. */
    changed?: { part: string; was: string; now: string }[];
  }[];
  handoffChange: { status: string; at: string } | null;
  /** Finished work just checked, with something to put right. */
  fileChecks: { id: string; cardId: string; card: string; problems: number }[];
};

const REJECTED_DAYS = 60;

/** Suggestions people turned down lately, so the agent does not make them again. */
export async function rejectedBefore(db: Db, bookIds: string[], now: Date) {
  if (bookIds.length === 0) return [];
  const rows = await db
    .select()
    .from(agentProposals)
    .where(
      and(
        inArray(agentProposals.projectId, bookIds),
        eq(agentProposals.status, "rejected"),
        gt(agentProposals.decidedAt, new Date(now.getTime() - REJECTED_DAYS * 86_400_000)),
        lte(agentProposals.decidedAt, now),
      ),
    )
    .orderBy(desc(agentProposals.decidedAt))
    .limit(12);
  return rows.map((p) => ({
    bookId: p.projectId,
    on: dateIn(businessTimeZone(), p.decidedAt!),
    suggestion: redactText(proposalTitle(p.payload)).text,
    reason: p.decisionReason ?? "none given",
  }));
}

/** Suggestions no person has decided on yet: none of this has happened. */
export async function awaitingDecision(db: Db, bookIds: string[]) {
  if (bookIds.length === 0) return [];
  const rows = await db
    .select()
    .from(agentProposals)
    .where(and(inArray(agentProposals.projectId, bookIds), eq(agentProposals.status, "pending")))
    .orderBy(desc(agentProposals.createdAt))
    .limit(20);
  return rows.map((p) => ({
    bookId: p.projectId,
    suggestion: redactText(proposalTitle(p.payload)).text,
    ...(p.payload.kind === "card_change" && p.payload.changes.ownerName ? { wouldGoTo: p.payload.changes.ownerName } : {}),
  }));
}

/** June's calls of the last two weeks and how each stands now, so the plan does not keep one that is over. */
export async function recentCalls(db: Db, bookIds: string[], now: Date) {
  if (bookIds.length === 0) return [];
  const rows = await db
    .select()
    .from(scheduledCalls)
    .where(and(inArray(scheduledCalls.projectId, bookIds), gt(scheduledCalls.createdAt, new Date(now.getTime() - 14 * 86_400_000))))
    .orderBy(desc(scheduledCalls.createdAt))
    .limit(10);
  return rows.map((c) => ({
    bookId: c.projectId,
    call: c.flow,
    state: c.state === "held" ? "held: waiting for a person's approval" : c.state,
    reason: c.reason ? redactText(c.reason).text : null,
  }));
}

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
  if ((await autonomyFor(db, "assignment", projectId, env)).mode !== "off" && !(await handoffOpen(db, projectId))) {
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

  const roadmap = await roadmapReady(db, projectId, now, env);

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

  const commentRows = await db
    .select({ comment: comments, card: tasks.title, by: staffUsers.name })
    .from(comments)
    .innerJoin(tasks, eq(comments.taskId, tasks.id))
    .leftJoin(staffUsers, eq(comments.authorId, staffUsers.id))
    .where(
      and(
        eq(tasks.projectId, projectId),
        ne(tasks.stage, "cancelled"),
        isNull(comments.deletedAt),
        eq(comments.authorType, "staff"),
        // One written in the ERP reaches us later, perhaps after the agent last looked.
        or(
          gt(comments.createdAt, sinceActivity),
          sql`exists (select 1 from ${erpLinks} where ${erpLinks.kind} = 'comment' and ${erpLinks.localId} = ${comments.id} and (${erpLinks.synced} ->> 'arrived')::timestamptz > ${sinceActivity.toISOString()}::timestamptz)`,
        ),
        lte(comments.createdAt, now),
      ),
    )
    .orderBy(desc(comments.createdAt))
    .limit(10);
  const logged = await loggedCalls(db, [...new Set(commentRows.map((r) => r.comment.taskId))]);
  const newComments = commentRows.map(({ comment, card, by }) => ({
    id: comment.id,
    cardId: comment.taskId,
    card,
    by,
    at: comment.createdAt.toISOString(),
    text: redactText(plainText(comment.body)).text.slice(0, COMMENT_CHARS),
    ...(logged.has(comment.taskId) ? { callLoggedHere: redactText(logged.get(comment.taskId)!.summary).text } : {}),
  }));

  const decisionRows = await db
    .select({ proposal: agentProposals, by: staffUsers.name })
    .from(agentProposals)
    .leftJoin(staffUsers, eq(agentProposals.decidedById, staffUsers.id))
    .where(
      and(
        eq(agentProposals.projectId, projectId),
        inArray(agentProposals.status, ["approved", "rejected"]),
        gt(agentProposals.decidedAt, sinceActivity),
        lte(agentProposals.decidedAt, now),
      ),
    )
    .orderBy(desc(agentProposals.decidedAt))
    .limit(10);
  const decisions = decisionRows.map(({ proposal, by }) => ({
    id: proposal.id,
    suggestion: redactText(proposalTitle(proposal.payload)).text,
    outcome: proposal.status === "approved" ? ("approved" as const) : ("rejected" as const),
    by,
    at: proposal.decidedAt!.toISOString(),
    ...(proposal.decisionReason ? { reason: proposal.decisionReason } : {}),
    ...(proposal.editedFrom
      ? {
          changed: editsMade(proposal.editedFrom, proposal.payload).map((e) => ({
            part: e.part,
            was: redactText(e.was).text,
            now: redactText(e.now).text,
          })),
        }
      : {}),
  }));

  const [handoffRow] = await db
    .select({ status: handoffs.status, updatedAt: handoffs.updatedAt })
    .from(handoffs)
    .where(
      and(eq(handoffs.projectId, projectId), gt(handoffs.updatedAt, sinceActivity), lte(handoffs.updatedAt, now)),
    );
  const handoffChange = handoffRow ? { status: handoffRow.status, at: handoffRow.updatedAt.toISOString() } : null;

  const checkRows = await db
    .select({ check: fileChecks, card: tasks.title })
    .from(fileChecks)
    .innerJoin(tasks, eq(fileChecks.taskId, tasks.id))
    .where(and(eq(tasks.projectId, projectId), eq(tasks.stage, "review"), gt(fileChecks.updatedAt, sinceActivity), lte(fileChecks.updatedAt, now)))
    .orderBy(desc(fileChecks.createdAt))
    .limit(5);
  const checked = checkRows
    .map(({ check, card }) => ({
      id: check.id,
      cardId: check.taskId,
      card,
      problems: problemsIn(check.points, check.settled.map((s) => s.key)).length,
    }))
    .filter((c) => c.problems > 0);

  // The oldest one counts, so a steady stream of them cannot put the agent off for good.
  const fromPeople = [...newComments, ...decisions, ...(handoffChange ? [handoffChange] : [])].map((p) => Date.parse(p.at));
  const settled = fromPeople.length > 0 && Math.min(...fromPeople) <= now.getTime() - SETTLE_MS;

  // An answer to a file check is read at once, so that a new file is not checked for the same points.
  const openChecks = await lastChecks(db, [...new Set(newComments.map((c) => c.cardId))]);
  const answersCheck = newComments.some((c) => {
    const check = openChecks.get(c.cardId);
    return !!check && check.problems.length > 0 && Date.parse(c.at) > Date.parse(check.at);
  });

  const wakes =
    settled ||
    answersCheck ||
    endedCalls.length > 0 ||
    assignableCardIds.length > 0 ||
    dueCallFlows.length > 0 ||
    roadmap !== null ||
    updatedCards.length > 0 ||
    updatedBriefs.length > 0 ||
    newForms.length > 0 ||
    checked.length > 0;
  const hasTriggers = wakes || fromPeople.length > 0;

  const fingerprint = JSON.stringify([
    endedCalls.map((c) => c.id),
    assignableCardIds.map((a) => `${a.cardId}:${a.currentOwnerId}`),
    dueCallFlows.map((d) => d.flow),
    updatedCards.map((c) => `${c.id}:${c.updatedAt}`),
    updatedBriefs.map((b) => `${b.type}:${b.updatedAt}`),
    newForms.map((f) => f.id),
    newComments.map((c) => c.id),
    decisions.map((d) => d.id),
    handoffChange?.at ?? null,
    ...(roadmap ? [roadmap.key] : []),
    ...checked.map((c) => `${c.id}:${c.problems}`),
  ]);

  return {
    hasTriggers,
    wakes,
    fingerprint,
    endedCalls,
    assignableCardIds,
    dueCallFlows,
    roadmap,
    updatedCards,
    updatedBriefs,
    newForms,
    newComments,
    decisions,
    handoffChange,
    fileChecks: checked,
  };
}
