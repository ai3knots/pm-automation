// Changes an agent suggests. Nothing moves until a person approves, and an
// approval goes through the same service as the person's own edit, with its
// rules and its history.
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, notInArray, type SQL, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  agentProposals,
  agentSessions,
  briefs,
  callFollowUps,
  clients,
  projects,
  staffUsers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import {
  type AnswerValue,
  type ProposalDto,
  type ProposalPayload,
} from "../../lib/agent";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { dateIn, formatDate } from "../../lib/dates";
import { isOnAccountTeam, type StaffDto } from "../../lib/domain";
import { MEMORY_LIMITS } from "../../lib/ai-memory";
import { setDatesTitle } from "../../lib/handoff";
import { HEALTH_LABELS } from "../../lib/health";
import { roadmapText } from "../../lib/roadmap";
import { DEPARTMENT_LABELS, isAdmin, managesAccounts } from "../../lib/roles";
import { SCREEN_REASON_LABELS, screenText, sensitiveIn } from "../../lib/screen";
import { saveBrief } from "../briefs";
import { verifyCommentSources } from "../comment-sources";
import { addAiComment, findRecentAiThread } from "../comments";
import { addMemory } from "./memory";
import { getClient, updateLead } from "../leads";
import { mayEmail, sendEmail } from "../mail";
import { gmailMailbox } from "../mail/gmail";
import { AppError } from "../errors";
import { settledDateCards } from "../form-received";
import { healthSummaries, recordHealth } from "../health";
import { getProject, onAccountTeam, updateProject } from "../projects";
import { TASK_STAGE_LABELS } from "../../lib/task-board";
import { createTask, updateTask } from "../tasks";
import { businessTimeZone } from "../time-zone";
import { logInteraction, recordChange } from "../timeline";
import { parse, parseId, proposalDecision } from "../validation";
import { editableParts, editProposal } from "./proposal-edits";
import { proposalTitle } from "./proposal-titles";
import { agentEntry } from "./records";
import type { SessionRow } from "./sessions";

export { proposalTitle };

const MAX_PER_CALL = 40;

/** What a suggestion is about, where a call can only mean its latest word on it. */
function subject(payload: ProposalPayload) {
  switch (payload.kind) {
    case "client_correction":
    case "project_correction":
      return `${payload.kind}:${payload.field}`;
    case "brief_answer":
      return `${payload.kind}:${payload.briefType}:${payload.field}`;
    case "health_checkpoint":
      return payload.kind;
    // Each piece of news or feedback stands on its own.
    default:
      return null;
  }
}

/**
 * A suggestion the CRM makes itself, such as a reminder email for someone to approve.
 * It waits in the same inbox, and does nothing until a person approves it.
 */
export async function addSystemProposal(
  db: Db,
  projectId: string,
  payload: ProposalPayload,
  now = new Date(),
  { key }: { key?: string } = {},
) {
  // The same suggestion, still waiting, is not made twice: it is the one already there.
  if (key) {
    const same = await pendingProposal(db, projectId, key);
    if (same) return same;
  }
  // A suggestion about a card keeps how the card was, so it can be withdrawn once that changes.
  let cardWas: CardWas | undefined;
  if (payload.kind === "card_comment" || payload.kind === "card_change") {
    const [card] = await db.select({ stage: tasks.stage, ownerId: tasks.assigneeId }).from(tasks).where(eq(tasks.id, payload.taskId));
    if (card) cardWas = card;
  }
  const kept = { ...payload, ...(key ? { key } : {}), ...(cardWas ? { cardWas } : {}) };
  const [made] = await db
    .insert(agentProposals)
    .values({ source: "system", sessionId: null, projectId, payload: kept as ProposalPayload, createdAt: now })
    .returning({ id: agentProposals.id });
  return made.id;
}

/** The person, unless they have left since. */
async function stillHere(db: Db, staffId?: string) {
  if (!staffId) return null;
  const [person] = await db
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(and(eq(staffUsers.id, staffId), eq(staffUsers.isActive, true)));
  return person?.id ?? null;
}

/** How a card was when a suggestion about it was made. */
type CardWas = { stage: string; ownerId: string };

/** The CRM's own suggestion under this key that is still waiting for a person, or null. */
export async function pendingProposal(db: Db, projectId: string, key: string) {
  const [same] = await db
    .select({ id: agentProposals.id })
    .from(agentProposals)
    .where(
      and(
        eq(agentProposals.projectId, projectId),
        eq(agentProposals.status, "pending"),
        eq(agentProposals.source, "system"),
        sql`${agentProposals.payload}->>'key' = ${key}`,
      ),
    )
    .limit(1);
  return same?.id ?? null;
}

/** How long a suggestion about a card waits for a person before the CRM withdraws it. */
export const CARD_SUGGESTION_DAYS = 7;

/** Suggestions about a card: they only make sense while the card is as it was. */
const ABOUT_A_CARD = ["card_comment", "card_change", "roadmap"] as const;
const FINISHED = ["completed", "published", "cancelled"] as const;

/** The cards of a roadmap that still have no end date and are open. */
const undatedOf = (db: Db, projectId: string, ids?: string[]) =>
  db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        ids ? inArray(tasks.id, ids) : isNotNull(tasks.clientType),
        isNull(tasks.dueDate),
        isNull(tasks.archivedAt),
        notInArray(tasks.stage, [...FINISHED]),
      ),
    );

/**
 * Why a suggestion about a card no longer fits it, or null: the card was finished, cancelled or
 * removed, or its stage or owner changed after the suggestion was made.
 */
async function cardMovedOn(db: Db, projectId: string, payload: ProposalPayload, since: Date) {
  if (payload.kind === "roadmap") {
    const open = await undatedOf(db, projectId, payload.items.map((i) => i.taskId));
    return open.length === 0 ? "The cards already have dates" : null;
  }
  if (payload.kind !== "card_comment" && payload.kind !== "card_change") return null;
  const [card] = await db.select({ stage: tasks.stage, ownerId: tasks.assigneeId }).from(tasks).where(eq(tasks.id, payload.taskId));
  if (!card || card.stage === "completed" || card.stage === "cancelled") return "The card is finished or gone";
  const was = (payload as { cardWas?: CardWas }).cardWas;
  if (was) return was.stage !== card.stage || was.ownerId !== card.ownerId ? "The card’s stage or owner has changed since" : null;
  // Made before suggestions kept how the card was: its history says.
  const taskId = payload.taskId;
  const [changed] = await db
    .select({ id: timelineEntries.id })
    .from(timelineEntries)
    .where(
      and(
        eq(timelineEntries.taskId, taskId),
        gt(timelineEntries.occurredAt, since),
        sql`(${timelineEntries.changes} @> '[{"field":"stage"}]'::jsonb or ${timelineEntries.changes} @> '[{"field":"assigneeId"}]'::jsonb)`,
      ),
    )
    .limit(1);
  return changed ? "The card’s stage or owner has changed since" : null;
}

/** Withdraws a suggestion nobody decided. It leaves the inbox, and no one is named as deciding it. */
async function expire(db: Db, proposalId: string, now: Date) {
  await db
    .update(agentProposals)
    .set({ status: "expired", decidedAt: now, updatedAt: now })
    .where(and(eq(agentProposals.id, proposalId), eq(agentProposals.status, "pending")));
}

/**
 * For the worker: withdraws the CRM's suggestions about a card that no longer fit it (its stage
 * or owner changed since), or that have waited longer than CARD_SUGGESTION_DAYS. Returns how many.
 */
export async function expireStaleProposals(db: Db, now = new Date()) {
  const waiting = await db
    .select({ id: agentProposals.id, projectId: agentProposals.projectId, payload: agentProposals.payload, createdAt: agentProposals.createdAt })
    .from(agentProposals)
    .where(
      and(
        eq(agentProposals.status, "pending"),
        eq(agentProposals.source, "system"),
        inArray(sql<string>`${agentProposals.payload}->>'kind'`, [...ABOUT_A_CARD]),
      ),
    );
  const old = new Date(now.getTime() - CARD_SUGGESTION_DAYS * 86_400_000);
  let expired = 0;
  for (const p of waiting) {
    if (p.createdAt < old || (await cardMovedOn(db, p.projectId, p.payload as ProposalPayload, p.createdAt))) {
      await expire(db, p.id, now);
      expired += 1;
    }
  }
  return expired;
}

export async function addProposal(
  db: Db,
  session: SessionRow,
  payload: ProposalPayload,
  now: Date,
) {
  // Without what was said: it may be corrected or rejected, and the timeline is for good.
  const noted = () =>
    agentEntry(db, session, `Suggested, waiting for approval: ${proposalTitle(payload)}`, now);
  const about = subject(payload);
  if (about) {
    const waiting = await db
      .select({ id: agentProposals.id, payload: agentProposals.payload })
      .from(agentProposals)
      .where(and(eq(agentProposals.sessionId, session.id), eq(agentProposals.status, "pending")));
    const earlier = waiting.find((p) => subject(p.payload) === about);
    if (earlier) {
      await db
        .update(agentProposals)
        .set({ payload, updatedAt: now })
        .where(eq(agentProposals.id, earlier.id));
      if (proposalTitle(earlier.payload) !== proposalTitle(payload)) await noted();
      return;
    }
  }
  const [{ made }] = await db
    .select({ made: count() })
    .from(agentProposals)
    .where(eq(agentProposals.sessionId, session.id));
  if (made >= MAX_PER_CALL) throw new AppError(409, "This call has made all the suggestions it may");
  await db
    .insert(agentProposals)
    .values({ sessionId: session.id, projectId: session.projectId, payload, createdAt: now });
  await noted();
}

/** The project's PM or one of its account managers, or an admin. */
const canDecide = (actor: StaffDto, onTeam: boolean) =>
  isAdmin(actor.role) || (managesAccounts(actor.role) && onTeam);

/** An answer as the brief screens would show it. */
export function shownAnswer(payload: Extract<ProposalPayload, { kind: "brief_answer" }>, value: unknown) {
  if (value === undefined || value === null) return null;
  const options = BRIEF_FIELDS[payload.briefType].find((f) => f.key === payload.field)?.options;
  const one = (item: AnswerValue) => {
    if (typeof item === "boolean") return item ? "Yes" : "No";
    return options?.find((o) => o.value === item)?.label ?? String(item);
  };
  return Array.isArray(value) ? value.map(one).join(", ") : one(value as AnswerValue);
}

/** What is recorded now, what was suggested, and anything to watch for. */
async function compare(db: Db, projectId: string, clientId: string, payload: ProposalPayload, aiNote: string | null = null) {
  switch (payload.kind) {
    case "brief_answer": {
      const [brief] = await db
        .select({ answers: briefs.answers })
        .from(briefs)
        .where(and(eq(briefs.projectId, projectId), eq(briefs.type, payload.briefType)));
      return {
        current: shownAnswer(payload, brief?.answers?.[payload.field]),
        proposed: shownAnswer(payload, payload.value) ?? "",
        caution: aiNote ? `Checked against the call by the AI assistant: ${aiNote}` : null,
      };
    }
    case "client_correction":
      return {
        current: (await getClient(db, clientId))[payload.field],
        proposed: payload.value,
        caution: null,
      };
    case "project_correction":
      return {
        current: (await getProject(db, projectId))[payload.field],
        proposed: payload.value,
        caution: null,
      };
    case "health_checkpoint": {
      const rating = (await healthSummaries(db, [projectId])).get(projectId)?.rating;
      return {
        current: rating ? HEALTH_LABELS[rating] : "Not rated",
        proposed: payload.reason,
        caution: null,
      };
    }
    case "client_update": {
      const reasons = screenText(payload.summary);
      const found = reasons.map((r) => SCREEN_REASON_LABELS[r]).join(" and ");
      return {
        current: null,
        proposed: payload.summary,
        caution: reasons.length > 0 ? `Reads like ${found}.` : null,
      };
    }
    case "scope_flag":
      return {
        current: null,
        proposed: payload.detail,
        caution: `Noticed from: ${payload.evidence.join("; ")}. Approving adds a card for the PM to check with sales. It changes nothing the client sees.`,
      };
    case "task_suggestion":
      return {
        current: null,
        proposed: [
          payload.description,
          payload.department &&
            [
              `Department: ${DEPARTMENT_LABELS[payload.department]}`,
              `Owner: ${payload.ownerName ?? "you, as nobody leads that department"}`,
              `End date: ${payload.dueDate ? formatDate(payload.dueDate) : "none"}`,
            ].join("\n"),
          `Why: ${payload.reason}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
        caution: payload.department
          ? `Noticed from: ${payload.evidence.join("; ")}. Approving gives this work to the production team, so check that the price and scope are agreed.`
          : `Noticed from: ${payload.evidence.join("; ")}. Approving adds an internal card. It is not client work.`,
      };
    case "card_change": {
      const [card] = await db
        .select({ startDate: tasks.startDate, dueDate: tasks.dueDate, stage: tasks.stage, owner: staffUsers.name })
        .from(tasks)
        .innerJoin(staffUsers, eq(tasks.assigneeId, staffUsers.id))
        .where(eq(tasks.id, payload.taskId));
      const c = payload.changes;
      const lines = [
        c.startDate !== undefined && `Start date: ${c.startDate ?? "none"}`,
        c.dueDate !== undefined && `End date: ${c.dueDate ?? "none"}`,
        c.stage && `Stage: ${TASK_STAGE_LABELS[c.stage]}`,
        c.ownerId && `Owner: ${c.ownerName ?? "someone else"}`,
      ].filter(Boolean);
      const now = card
        ? [`Start date: ${card.startDate ?? "none"}`, `End date: ${card.dueDate ?? "none"}`, `Stage: ${TASK_STAGE_LABELS[card.stage]}`, `Owner: ${card.owner}`]
        : [];
      return {
        current: now.join("\n") || null,
        proposed: `${lines.join("\n")}\n\nWhy: ${payload.reason}`,
        caution: c.ownerId
          ? `Noticed from: ${payload.evidence.join("; ") || "the project record"}. Approving gives the card to this person.`
          : c.stage === "revisions"
            ? `Noticed from: ${payload.evidence.join("; ") || "the project record"}. Approving makes it the team's turn again.`
            : c.stage === "completed"
              ? `Noticed from: ${payload.evidence.join("; ") || "the project record"}. Approving closes this work, so check that the client approved this version.`
            : `Noticed from: ${payload.evidence.join("; ") || "the project record"}. If this is a date the client was told, tell them before you approve.`,
      };
    }
    case "card_comment": {
      const tagged = payload.mentionNames.length > 0 ? `Tagging: ${payload.mentionNames.join(", ")}\n\n` : "";
      return {
        current: null,
        proposed: `${tagged}${payload.message}\n\nWhy: ${payload.reason}`,
        caution: `Noticed from: ${payload.evidence.join("; ") || "the project record"}. Approving posts this comment on "${payload.work}".`,
      };
    }
    case "email_draft":
      return {
        current: null,
        proposed: `To: ${payload.to}
Subject: ${payload.subject}

${payload.text}`,
        caution: `${payload.blanks?.length ? `Choose Edit and fill in ${payload.blanks.join(" and ")} first. ` : ""}${payload.ai ? "Written by the AI assistant. " : ""}Approving sends this email now, from the company mailbox. ${payload.reason}`,
      };
    case "memory_note":
      return {
        current: null,
        proposed: payload.note,
        caution: `Noticed on the call: ${payload.evidence}. If you approve, June is told this on later calls with this client, for ${MEMORY_LIMITS.monthsKept} months.`,
      };
    case "roadmap": {
      const past = payload.items.some((i) => i.startDate <= dateIn(businessTimeZone(), new Date()));
      return {
        current: null,
        proposed: roadmapText(payload),
        caution: [
          payload.late && "It ends after the date the client hopes for.",
          past && "Some work starts today or earlier.",
          `Based on: ${payload.evidence.join("; ")}. Approving sets all these dates on the cards.`,
        ]
          .filter(Boolean)
          .join(" "),
      };
    }
    case "revision_feedback": {
      const [work] = await db
        .select({ stage: tasks.stage })
        .from(tasks)
        .where(eq(tasks.id, payload.taskId));
      return {
        current: null,
        proposed: payload.feedback,
        caution:
          work?.stage === "waiting"
            ? `Approving posts this feedback as a comment on "${payload.work}" and tags its owner.`
            : `This work is not waiting on the client at the moment. Approving still posts the feedback as a comment on "${payload.work}".`,
      };
    }
  }
}

export async function listProposals(
  db: Db,
  actor: StaffDto,
  where: SQL | undefined,
  newestFirst = false,
): Promise<ProposalDto[]> {
  const rows = await db
    .select({
      proposal: agentProposals,
      project: projects,
      clientName: clients.name,
      flow: agentSessions.flow,
      decidedBy: staffUsers.name,
    })
    .from(agentProposals)
    .innerJoin(projects, eq(agentProposals.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(agentSessions, eq(agentProposals.sessionId, agentSessions.id))
    .leftJoin(staffUsers, eq(agentProposals.decidedById, staffUsers.id))
    .where(where)
    .orderBy(newestFirst ? desc(agentProposals.createdAt) : asc(agentProposals.createdAt));
  const theirs = new Set(
    (await db.select({ id: projects.id }).from(projects).where(onAccountTeam(db, actor.id))).map(
      (p) => p.id,
    ),
  );
  const result: ProposalDto[] = [];
  for (const { proposal, project, clientName, flow, decidedBy } of rows) {
    const payload = proposal.payload;
    const sources =
      payload.kind === "card_comment"
        ? payload.sources
        : payload.kind === "revision_feedback" && proposal.sessionId
          ? await verifyCommentSources(db, project.id, [{ kind: "call", sessionId: proposal.sessionId }])
          : undefined;
    const targetTaskId =
      payload.kind === "card_comment" ||
      payload.kind === "revision_feedback" ||
      payload.kind === "card_change"
        ? payload.taskId
        : null;
    result.push({
      id: proposal.id,
      sessionId: proposal.sessionId,
      projectId: project.id,
      bookTitle: project.bookTitle,
      clientName,
      flow,
      kind: payload.kind,
      ...(payload.kind === "email_draft" && payload.ai ? { ai: true } : {}),
      title: proposalTitle(payload),
      ...(await compare(db, project.id, project.clientId, payload, proposal.aiNote)),
      // A withdrawn one is only ever listed with its call; it reads as not approved.
      status: proposal.status === "expired" ? "rejected" : proposal.status,
      ...(proposal.status === "expired" ? { withdrawn: true } : {}),
      createdAt: proposal.createdAt.toISOString(),
      decidedBy,
      decidedAt: proposal.decidedAt?.toISOString() ?? null,
      canDecide: canDecide(actor, theirs.has(project.id)),
      ...(proposal.status === "pending" ? { editable: editableParts(payload) } : {}),
      ...(proposal.decisionReason ? { reason: proposal.decisionReason } : {}),
      ...(proposal.editedFrom ? { edited: true } : {}),
      ...(sources && sources.length > 0 ? { sources } : {}),
      ...(targetTaskId ? { targetTaskId } : {}),
    });
  }
  return result;
}


/** What approving a suggestion did that the person should hear about. */
type Applied = { note?: string } | void;

/** Carries out an approved suggestion, as the person who approved it. An email is sent after, see decideProposal. */
async function apply(db: Db, actor: StaffDto, projectId: string, payload: ProposalPayload, sessionId?: string | null): Promise<Applied> {
  switch (payload.kind) {
    case "brief_answer": {
      const [brief] = await db
        .select({ answers: briefs.answers })
        .from(briefs)
        .where(and(eq(briefs.projectId, projectId), eq(briefs.type, payload.briefType)));
      await saveBrief(db, actor, projectId, payload.briefType, {
        answers: { ...brief?.answers, [payload.field]: payload.value },
      });
      return;
    }
    case "client_correction": {
      const { clientId } = await getProject(db, projectId);
      await updateLead(db, actor, clientId, { [payload.field]: payload.value });
      return;
    }
    case "project_correction":
      await updateProject(db, actor, projectId, { [payload.field]: payload.value });
      return;
    case "health_checkpoint": {
      const [call] = sessionId
        ? await db.select({ flow: agentSessions.flow }).from(agentSessions).where(eq(agentSessions.id, sessionId))
        : [];
      await recordHealth(db, actor, projectId, {
        rating: payload.rating,
        reason: payload.reason,
        // Only a welcome call counts as that checkpoint; any other call is just a rating.
        checkpoint: call?.flow === "welcome_call" ? "welcome_call" : null,
      });
      return;
    }
    case "client_update":
      await logInteraction(db, actor, projectId, {
        kind: "call",
        summary: payload.summary,
        clientSafe: true,
      });
      return;
    case "email_draft":
      // Sent once the decision is saved: see decideProposal.
      return;
    case "card_change":
      // The owner's name is there to be read, not to be saved.
      {
        const changes = { ...payload.changes };
        delete changes.ownerName;
        await updateTask(db, actor, payload.taskId, changes);
      }
      return;
    case "scope_flag":
    case "task_suggestion": {
      // An internal card for the PM, with where it came from. Never client work.
      const { pmId } = await getProject(db, projectId);
      // One about what sales promised is for us alone: the ERP is never sent it.
      const flag = payload.kind === "scope_flag";
      const body = flag ? payload.detail : `${payload.description}

Why: ${payload.reason}`;
      await createTask(db, actor, projectId, {
        title: (flag ? `Confirm with sales: ${payload.title}` : payload.title).slice(0, 200),
        description: `${body}

Noticed from: ${payload.evidence.join("; ")}`.slice(0, 4000),
        estimatedHours: flag ? 0.5 : 1,
        priority: flag
          ? payload.severity === "high" ? "high" : "medium"
          : payload.priority,
        ownerId: (flag ? null : await stillHere(db, payload.ownerId)) ?? pmId ?? undefined,
        ...(!flag && payload.dueDate ? { dueDate: payload.dueDate } : {}),
      }, { internal: flag });
      return;
    }
    case "card_comment": {
      const posted = await addAiComment(db, {
        projectId,
        taskId: payload.taskId,
        parentId: payload.parentCommentId ?? null,
        message: payload.message,
        mentionIds: payload.mentionIds,
        sources: payload.sources,
      });
      if (posted.repeated) return { note: "That was already said on the card, so nothing new was posted" };
      return;
    }
    case "memory_note": {
      const { clientId } = await getProject(db, projectId);
      await addMemory(db, actor, { clientId, projectId, sessionId: sessionId ?? null, note: payload.note });
      return;
    }
    case "roadmap": {
      // One dated by hand, or finished, since the draft keeps what it has.
      const open = new Set((await undatedOf(db, projectId, payload.items.map((i) => i.taskId))).map((t) => t.id));
      const kept: string[] = [];
      for (const { taskId, work, startDate, dueDate } of payload.items) {
        if (open.has(taskId)) await updateTask(db, actor, taskId, { startDate, dueDate });
        else kept.push(work);
      }
      const { bookTitle } = await getProject(db, projectId);
      const settled = await settledDateCards(db, projectId, bookTitle);
      if ((await undatedOf(db, projectId)).length === 0) settled.push(setDatesTitle(bookTitle));
      if (settled.length > 0) {
        const cards = await db
          .select({ id: tasks.id })
          .from(tasks)
          .where(
            and(
              eq(tasks.projectId, projectId),
              inArray(tasks.title, settled),
              isNull(tasks.archivedAt),
              notInArray(tasks.stage, [...FINISHED]),
            ),
          );
        for (const card of cards) await updateTask(db, actor, card.id, { stage: "completed" });
      }
      return kept.length > 0 ? { note: `Left as they were: ${kept.join(", ")}` } : undefined;
    }
    case "revision_feedback": {
      const { pmId } = await getProject(db, projectId);
      const [card] = await db
        .select({ assigneeId: tasks.assigneeId, stage: tasks.stage, clientType: tasks.clientType })
        .from(tasks)
        .where(and(eq(tasks.id, payload.taskId), eq(tasks.projectId, projectId)));
      const sources = sessionId
        ? await verifyCommentSources(db, projectId, [{ kind: "call", sessionId }])
        : [];
      const parentId = await findRecentAiThread(db, payload.taskId);
      await addAiComment(db, {
        projectId,
        taskId: payload.taskId,
        parentId,
        message: `Revision feedback from the client:\n\n${payload.feedback}`,
        skipRepeats: false,
        mentionIds: [card?.assigneeId, pmId].filter((v): v is string => !!v),
        sources,
      });
      // The client has answered: the work is ours again, so reminders stop asking them for it.
      if (card?.clientType && card.stage === "waiting") {
        await updateTask(db, actor, payload.taskId, { stage: "in_progress" });
      }
    }
  }
}

export async function decideProposal(db: Db, actor: StaffDto, proposalId: string, input: unknown) {
  const decided = parse(proposalDecision, input);
  const id = parseId(proposalId);
  const approved = decided.decision === "approve";
  const edits = (decided.decision === "approve" && decided.edits) || {};
  const reason = (decided.decision === "reject" && decided.reason) || null;
  if (reason && sensitiveIn(reason).length > 0) throw new AppError(400, "Leave private details out of the reason");
  const [found] = await db.select().from(agentProposals).where(eq(agentProposals.id, id));
  if (!found) throw new AppError(404, "Suggestion not found");
  if (found.status === "expired") throw new AppError(409, "This card has changed since; the suggestion was withdrawn");
  if (found.status !== "pending") throw new AppError(409, "That has already been decided");
  if (!canDecide(actor, isOnAccountTeam(await getProject(db, found.projectId), actor.id))) {
    throw new AppError(403, "Only the project’s PM or AM, or an admin, can decide this");
  }
  // Checked before anything is decided, so a refusal leaves the suggestion as it was.
  if (approved && found.payload.kind === "email_draft" && !mayEmail(found.payload.to)) {
    throw new AppError(409, "That address is not allowed for email yet; ask an admin to add it");
  }
  // A suggestion about a card that has moved on is withdrawn rather than carried out.
  if (approved && (await cardMovedOn(db, found.projectId, found.payload, found.createdAt))) {
    await expire(db, found.id, new Date());
    throw new AppError(409, "This card has changed since; the suggestion was withdrawn");
  }
  const mailbox = approved && found.payload.kind === "email_draft" ? gmailMailbox() : null;

  let note: string | undefined;
  // As it was approved, with what the person changed in it.
  let final = found.payload;
  const dto = await db.transaction(async (tx) => {
    const [proposal] = await tx
      .select()
      .from(agentProposals)
      .where(eq(agentProposals.id, id))
      .for("update");
    if (!proposal) throw new AppError(404, "Suggestion not found");
    if (proposal.status !== "pending") throw new AppError(409, "That has already been decided");
    const project = await getProject(tx, proposal.projectId);
    if (!canDecide(actor, isOnAccountTeam(project, actor.id))) {
      throw new AppError(403, "Only the project’s PM or AM, or an admin, can decide this");
    }
    const edited = editProposal(proposal.payload, edits);
    final = edited ?? proposal.payload;
    if (approved && final.kind === "email_draft") {
      const { subject, text } = final;
      const left = final.blanks?.filter((blank) => subject.includes(blank) || text.includes(blank)) ?? [];
      if (left.length > 0) throw new AppError(400, `Fill in ${left.join(" and ")} in the email before you approve it`);
    }
    if (approved) note = (await apply(tx, actor, project.id, final, proposal.sessionId))?.note;
    await tx
      .update(agentProposals)
      .set({
        status: approved ? "approved" : "rejected",
        decidedById: actor.id,
        decidedAt: new Date(),
        decisionReason: reason,
        ...(edited ? { payload: final, editedFrom: proposal.editedFrom ?? proposal.payload } : {}),
      })
      .where(eq(agentProposals.id, proposal.id));
    // A follow-up a client asked June for went, or will not, with its draft.
    await tx
      .update(callFollowUps)
      .set({ state: approved ? "sent" : "stopped", updatedAt: new Date() })
      .where(and(eq(callFollowUps.proposalId, proposal.id), eq(callFollowUps.state, "queued")));
    await recordChange(
      tx,
      actor,
      project.id,
      `${approved ? (edited ? "Changed and approved" : "Approved") : "Rejected"} ${proposal.sessionId ? "a voice agent" : "a CRM"} suggestion: ${proposalTitle(final)}`,
    );
    const [dto] = await listProposals(tx, actor, eq(agentProposals.id, proposal.id));
    return dto;
  });

  // The email goes once the approval is saved, so it can never have gone while the suggestion
  // still reads as waiting. Pressing approve is a person sending it: the allowed addresses apply
  // as for any email. If the mail server refuses it, the suggestion waits again.
  if (mailbox && final.kind === "email_draft") {
    const draft = final;
    try {
      await sendEmail(db, mailbox, {
        to: draft.to,
        subject: draft.subject,
        text: draft.text,
        projectId: found.projectId,
        inReplyTo: draft.inReplyTo,
      });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      await db
        .update(agentProposals)
        .set({ status: "pending", decidedById: null, decidedAt: null, updatedAt: new Date() })
        .where(eq(agentProposals.id, found.id));
      await db
        .update(callFollowUps)
        .set({ state: "queued", updatedAt: new Date() })
        .where(and(eq(callFollowUps.proposalId, found.id), eq(callFollowUps.state, "sent")));
      await recordChange(db, actor, found.projectId, `The approved email "${draft.subject}" was not sent: ${why}`);
      throw error instanceof AppError ? error : new AppError(502, `The email was not sent: ${why}`);
    }
  }
  return note ? { ...dto, note } : dto;
}
