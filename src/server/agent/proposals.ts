// Changes an agent suggests. Nothing moves until a person approves, and an
// approval goes through the same service as the person's own edit, with its
// rules and its history.
import { and, asc, count, desc, eq, type SQL } from "drizzle-orm";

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
} from "../../db/schema";
import {
  type AnswerValue,
  type ProposalAlert,
  type ProposalDto,
  type ProposalPayload,
} from "../../lib/agent";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { isOnAccountTeam, type StaffDto } from "../../lib/domain";
import { MEMORY_LIMITS } from "../../lib/ai-memory";
import { HEALTH_LABELS } from "../../lib/health";
import { isAdmin, managesAccounts } from "../../lib/roles";
import { SCREEN_REASON_LABELS, screenText } from "../../lib/screen";
import { saveBrief } from "../briefs";
import { verifyCommentSources } from "../comment-sources";
import { addAiComment, findRecentAiThread } from "../comments";
import { addMemory } from "./memory";
import { getClient, updateLead } from "../leads";
import { sendEmail } from "../mail";
import { gmailMailbox } from "../mail/gmail";
import { AppError } from "../errors";
import { healthSummaries, recordHealth } from "../health";
import { getProject, onAccountTeam, updateProject } from "../projects";
import { TASK_STAGE_LABELS } from "../../lib/task-board";
import { createTask, updateTask } from "../tasks";
import { logInteraction, recordChange } from "../timeline";
import { parse, parseId, proposalDecision } from "../validation";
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
    const waiting = await db
      .select({ id: agentProposals.id, payload: agentProposals.payload })
      .from(agentProposals)
      .where(and(eq(agentProposals.projectId, projectId), eq(agentProposals.status, "pending"), eq(agentProposals.source, "system")));
    const same = waiting.find((p) => (p.payload as { key?: string }).key === key);
    if (same) return same.id;
  }
  const [made] = await db
    .insert(agentProposals)
    .values({ source: "system", sessionId: null, projectId, payload: (key ? { ...payload, key } : payload) as ProposalPayload, createdAt: now })
    .returning({ id: agentProposals.id });
  return made.id;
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
        proposed: `${payload.description}

Why: ${payload.reason}`,
        caution: `Noticed from: ${payload.evidence.join("; ")}. Approving adds an internal card. It is not client work.`,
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
        caution: `${payload.ai ? "Written by the AI assistant. " : ""}Approving sends this email now, from the company mailbox. ${payload.reason}`,
      };
    case "memory_note":
      return {
        current: null,
        proposed: payload.note,
        caution: `Noticed on the call: ${payload.evidence}. If you approve, June is told this on later calls with this client, for ${MEMORY_LIMITS.monthsKept} months.`,
      };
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
      title: proposalTitle(payload),
      ...(await compare(db, project.id, project.clientId, payload, proposal.aiNote)),
      status: proposal.status,
      createdAt: proposal.createdAt.toISOString(),
      decidedBy,
      decidedAt: proposal.decidedAt?.toISOString() ?? null,
      canDecide: canDecide(actor, theirs.has(project.id)),
      ...(sources && sources.length > 0 ? { sources } : {}),
      ...(targetTaskId ? { targetTaskId } : {}),
    });
  }
  return result;
}

/** Books of mine with suggestions waiting. */
export async function listProposalAlerts(db: Db, staff: StaffDto): Promise<ProposalAlert[]> {
  return db
    .select({ projectId: projects.id, bookTitle: projects.bookTitle, count: count() })
    .from(agentProposals)
    .innerJoin(projects, eq(agentProposals.projectId, projects.id))
    .where(
      and(
        eq(agentProposals.status, "pending"),
        onAccountTeam(db, staff.id),
      ),
    )
    .groupBy(projects.id, projects.bookTitle)
    .orderBy(asc(projects.bookTitle));
}

/** Carries out an approved suggestion, as the person who approved it. */
async function apply(db: Db, actor: StaffDto, projectId: string, payload: ProposalPayload, sessionId?: string | null) {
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
    case "health_checkpoint":
      await recordHealth(db, actor, projectId, {
        rating: payload.rating,
        reason: payload.reason,
        checkpoint: "welcome_call",
      });
      return;
    case "client_update":
      await logInteraction(db, actor, projectId, {
        kind: "call",
        summary: payload.summary,
        clientSafe: true,
      });
      return;
    case "email_draft": {
      // Pressing approve is a person sending it, so the allowed addresses apply as for any email.
      await sendEmail(db, gmailMailbox(), {
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        projectId,
        inReplyTo: payload.inReplyTo,
      });
      return;
    }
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
        ownerId: pmId ?? undefined,
      });
      return;
    }
    case "card_comment":
      await addAiComment(db, {
        projectId,
        taskId: payload.taskId,
        parentId: payload.parentCommentId ?? null,
        message: payload.message,
        mentionIds: payload.mentionIds,
        sources: payload.sources,
      });
      return;
    case "memory_note": {
      const { clientId } = await getProject(db, projectId);
      await addMemory(db, actor, { clientId, projectId, sessionId: sessionId ?? null, note: payload.note });
      return;
    }
    case "revision_feedback": {
      const { pmId } = await getProject(db, projectId);
      const [card] = await db
        .select({ assigneeId: tasks.assigneeId })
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
        mentionIds: [card?.assigneeId, pmId].filter((v): v is string => !!v),
        sources,
      });
    }
  }
}

export async function decideProposal(db: Db, actor: StaffDto, proposalId: string, input: unknown) {
  const { decision } = parse(proposalDecision, input);
  return db.transaction(async (tx) => {
    const [proposal] = await tx
      .select()
      .from(agentProposals)
      .where(eq(agentProposals.id, parseId(proposalId)))
      .for("update");
    if (!proposal) throw new AppError(404, "Suggestion not found");
    if (proposal.status !== "pending") throw new AppError(409, "That has already been decided");
    const project = await getProject(tx, proposal.projectId);
    if (!canDecide(actor, isOnAccountTeam(project, actor.id))) {
      throw new AppError(403, "Only the project’s PM or AM, or an admin, can decide this");
    }
    const approved = decision === "approve";
    if (approved) await apply(tx, actor, project.id, proposal.payload, proposal.sessionId);
    await tx
      .update(agentProposals)
      .set({
        status: approved ? "approved" : "rejected",
        decidedById: actor.id,
        decidedAt: new Date(),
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
      `${approved ? "Approved" : "Rejected"} ${proposal.sessionId ? "a voice agent" : "a CRM"} suggestion: ${proposalTitle(proposal.payload)}`,
    );
    const [dto] = await listProposals(tx, actor, eq(agentProposals.id, proposal.id));
    return dto;
  });
}
