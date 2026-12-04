// Changes an agent suggests. Nothing moves until a person approves, and an
// approval goes through the same service as the person's own edit, with its
// rules and its history.
import { and, asc, count, desc, eq, type SQL } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  agentProposals,
  agentSessions,
  briefs,
  clients,
  projects,
  staffUsers,
} from "../../db/schema";
import {
  CORRECTABLE_LABELS,
  type AnswerValue,
  type ProposalAlert,
  type ProposalDto,
  type ProposalPayload,
} from "../../lib/agent";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { isOnAccountTeam, type StaffDto } from "../../lib/domain";
import { HEALTH_LABELS } from "../../lib/health";
import { BRIEF_TYPE_LABELS } from "../../lib/intake";
import { isAdmin, managesAccounts } from "../../lib/roles";
import { SCREEN_REASON_LABELS, screenText } from "../../lib/screen";
import { saveBrief } from "../briefs";
import { getClient, updateLead } from "../leads";
import { AppError } from "../errors";
import { healthSummaries, recordHealth } from "../health";
import { getProject, onAccountTeam, updateProject } from "../projects";
import { logInteraction, recordChange } from "../timeline";
import { parse, parseId, proposalDecision } from "../validation";
import { agentEntry } from "./records";
import type { SessionRow } from "./sessions";

const MAX_PER_CALL = 40;

export function proposalTitle(payload: ProposalPayload) {
  switch (payload.kind) {
    case "brief_answer": {
      const field = BRIEF_FIELDS[payload.briefType].find((f) => f.key === payload.field);
      return `${BRIEF_TYPE_LABELS[payload.briefType]}: ${field?.label ?? payload.field}`;
    }
    case "client_correction":
    case "project_correction":
      return `Correct the ${CORRECTABLE_LABELS[payload.field]}`;
    case "health_checkpoint":
      return `Health after the welcome call: ${HEALTH_LABELS[payload.rating]}`;
    case "client_update":
      return "An update safe to tell the client";
  }
}

export async function addProposal(
  db: Db,
  session: SessionRow,
  payload: ProposalPayload,
  now: Date,
) {
  const [{ made }] = await db
    .select({ made: count() })
    .from(agentProposals)
    .where(eq(agentProposals.sessionId, session.id));
  if (made >= MAX_PER_CALL) throw new AppError(409, "This call has made all the suggestions it may");
  await db
    .insert(agentProposals)
    .values({ sessionId: session.id, projectId: session.projectId, payload, createdAt: now });
  // Without what was said: it may be corrected or rejected, and the timeline is for good.
  await agentEntry(db, session, `Suggested, waiting for approval: ${proposalTitle(payload)}`, now);
}

/** The project's PM or one of its account managers, or an admin. */
const canDecide = (actor: StaffDto, onTeam: boolean) =>
  isAdmin(actor.role) || (managesAccounts(actor.role) && onTeam);

/** An answer as the brief screens would show it. */
function shownAnswer(payload: Extract<ProposalPayload, { kind: "brief_answer" }>, value: unknown) {
  if (value === undefined || value === null) return null;
  const options = BRIEF_FIELDS[payload.briefType].find((f) => f.key === payload.field)?.options;
  const one = (item: AnswerValue) => {
    if (typeof item === "boolean") return item ? "Yes" : "No";
    return options?.find((o) => o.value === item)?.label ?? String(item);
  };
  return Array.isArray(value) ? value.map(one).join(", ") : one(value as AnswerValue);
}

/** What is recorded now, what was suggested, and anything to watch for. */
async function compare(db: Db, projectId: string, clientId: string, payload: ProposalPayload) {
  switch (payload.kind) {
    case "brief_answer": {
      const [brief] = await db
        .select({ answers: briefs.answers })
        .from(briefs)
        .where(and(eq(briefs.projectId, projectId), eq(briefs.type, payload.briefType)));
      return {
        current: shownAnswer(payload, brief?.answers?.[payload.field]),
        proposed: shownAnswer(payload, payload.value) ?? "",
        caution: null,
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
    .innerJoin(agentSessions, eq(agentProposals.sessionId, agentSessions.id))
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
    result.push({
      id: proposal.id,
      sessionId: proposal.sessionId,
      projectId: project.id,
      bookTitle: project.bookTitle,
      clientName,
      flow,
      kind: proposal.payload.kind,
      title: proposalTitle(proposal.payload),
      ...(await compare(db, project.id, project.clientId, proposal.payload)),
      status: proposal.status,
      createdAt: proposal.createdAt.toISOString(),
      decidedBy,
      decidedAt: proposal.decidedAt?.toISOString() ?? null,
      canDecide: canDecide(actor, theirs.has(project.id)),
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
async function apply(db: Db, actor: StaffDto, projectId: string, payload: ProposalPayload) {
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
    if (approved) await apply(tx, actor, project.id, proposal.payload);
    await tx
      .update(agentProposals)
      .set({
        status: approved ? "approved" : "rejected",
        decidedById: actor.id,
        decidedAt: new Date(),
      })
      .where(eq(agentProposals.id, proposal.id));
    await recordChange(
      tx,
      actor,
      project.id,
      `${approved ? "Approved" : "Rejected"} a voice agent suggestion: ${proposalTitle(proposal.payload)}`,
    );
    const [dto] = await listProposals(tx, actor, eq(agentProposals.id, proposal.id));
    return dto;
  });
}
