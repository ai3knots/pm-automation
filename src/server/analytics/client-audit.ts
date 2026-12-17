import "server-only";

import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import type { Db } from "@/db/client";
import {
  agentProposals,
  agentSessions,
  aiActions,
  aiHandsOff,
  aiHarnessRuns,
  brands,
  briefs,
  clientFiles,
  clientMemories,
  clients,
  concerns,
  deals,
  discoveryNotes,
  emails,
  formResponses,
  handoffResponses,
  handoffs,
  healthEvents,
  leadEvents,
  leadNotes,
  mailAccounts,
  paymentDocuments,
  paymentModes,
  payments,
  paymentSplits,
  projectBriefings,
  projectPlans,
  projects,
  staffUsers,
  tasks,
} from "@/db/schema";
import type { CallReport } from "@/lib/call-review";
import { dateIn } from "@/lib/dates";
import type { StaffDto } from "@/lib/domain";
import {
  type ConcernSeverity,
  effectiveRating,
  type HealthRating,
  PITCH_BLOCK_LABELS,
  type PitchBlock,
} from "@/lib/health";
import { type Actor, scopeOf } from "@/lib/rbac";

import { ensureActor, visibleLeadsWhere } from "../access";
import { AppError } from "../errors";
import { ledgerFor } from "../memory/ledger";

type StaffLedger = Awaited<ReturnType<typeof ledgerFor>>;
export type CallDigestDto = {
  summary: string;
  mood?: string | null;
  weSaidWeWould: string[];
  openQuestions: string[];
  confirmed: string[];
};
import { businessTimeZone } from "../time-zone";
import { isOverdue } from "../urgency";
import { parseId } from "../validation";

export type AuditSeverity = "critical" | "warning" | "info";
export type AuditStatus = "healthy" | "watch" | "at_risk" | "critical";
export type AuditCategory = "financial" | "promises" | "health_voice" | "delivery_comms" | "ai_governance";

export type ClientAuditFindingDto = {
  id: string;
  code: string;
  category: AuditCategory;
  severity: AuditSeverity;
  title: string;
  detail: string;
  detectedAt?: string;
  entity?: {
    kind: "email" | "call" | "file" | "payment" | "deal" | "concern" | "proposal" | "card" | "handoff";
    id: string;
    projectId?: string;
  };
  recommendedAction: string;
  investigatePrompt: string;
};

export type ClientAuditSummaryDto = {
  overallStatus: AuditStatus;
  riskScore: number;
  counts: { critical: number; warning: number; info: number };
  pitchBlocked: boolean;
  pitchBlockReasons: string[];
  slaMetrics: {
    unansweredEmailHours: number | null;
    overdueClientTasks: number;
    arrearsCents: number;
    overdueInstallments: number;
    openMajorConcerns: number;
    pendingProposals: number;
    unconfirmedPromises: number;
  };
  findings: ClientAuditFindingDto[];
};

export type ClientAuditDossierDto = {
  client: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    preferredChannel: string | null;
    status: string;
    leadStage: string;
    nextFollowUpAt: string | null;
    source: string | null;
    utmSource: string | null;
    utmCampaign: string | null;
    brand: { id: string; name: string; slug: string; color: string | null } | null;
    owner: { id: string; name: string } | null;
    doNotCallAt: string | null;
    createdAt: string;
    closedAt: string | null;
  };
  audit: ClientAuditSummaryDto;
  financials: {
    contractedCents: number;
    plansContractedCents: number;
    collectedCents: number;
    pendingCents: number;
    rejectedCount: number;
    refundedCents: number;
    chargebackCents: number;
    expenseCents: number;
    arrearsCents: number;
    overdueInstallmentCount: number;
    feeCents: number;
    netCents: number;
    outstandingCents: number;
    deals: {
      id: string;
      dealNumber: string;
      title: string;
      kind: string;
      status: string;
      handoffStatus: string;
      grossAmountCents: number;
      discountCents: number;
      discountReason: string | null;
      pitchBlockOverrideReason: string | null;
      documentCount: number;
      closedAt: string;
    }[];
    payments: {
      id: string;
      dealId: string;
      kind: string;
      amountCents: number;
      processorFeeCents: number;
      approvalStatus: string;
      dueDate: string | null;
      fulfillsPaymentId: string | null;
      reversesPaymentId: string | null;
      modeName: string | null;
      occurredAt: string;
      splits: { staffId: string; staffName: string; roleAtSale: string; amountCents: number }[];
    }[];
    repSplits: { staffId: string; staffName: string; amountCents: number }[];
  } | null;
  projects: {
    id: string;
    bookTitle: string;
    stage: string;
    state: string;
    endDate: string | null;
    clientTargetDate: string | null;
    handsOff: boolean;
    pm: { id: string; name: string } | null;
    am: { id: string; name: string } | null;
    health: {
      rating: HealthRating | null;
      recordedRating: HealthRating | null;
      reason: string | null;
      createdAt: string | null;
    };
    concerns: {
      id: string;
      summary: string;
      severity: string;
      status: string;
      source: string;
      ownerName: string | null;
      createdAt: string;
    }[];
    briefing: {
      summary: string;
      priority: string;
      risks: string[];
      nextSteps: string[];
      createdAt: string;
    } | null;
    briefs: { type: string; status: string; submittedOn: string | null }[];
    unreadFormAnswers: number;
    heldHandoffResponses: number;
    handoff: {
      status: string;
      promises: string[];
      spokenPromises: string[];
      promisesReviewedAt: string | null;
      clientExpectations: string | null;
    } | null;
  }[];
  tasks: {
    totalOpen: number;
    overdueClientFacing: number;
    waitingOnClient: number;
    items: {
      id: string;
      projectId: string;
      bookTitle: string;
      title: string;
      stage: string;
      clientType: string | null;
      dueDate: string | null;
      waitingSince: string | null;
      overdue: boolean;
      ownerName: string | null;
    }[];
  };
  emails: {
    id: string;
    projectId: string | null;
    mailAccountId: string | null;
    mailAccountAddress: string | null;
    state: string;
    address: string;
    subject: string;
    body: string | null;
    heldBack: string | null;
    senderVerified: boolean | null;
    automatic: boolean;
    occurredAt: string;
  }[];
  calls: {
    id: string;
    projectId: string;
    flow: string;
    direction: string;
    connected: boolean;
    stage: string;
    verification: string;
    digest: CallDigestDto | null;
    report: CallReport | null;
    createdAt: string;
    endedAt: string | null;
  }[];
  files: {
    id: string;
    projectId: string | null;
    name: string;
    source: string;
    contentType: string;
    sizeBytes: number | null;
    inspectedAt: string | null;
    summary: Record<string, unknown> | null;
    receivedAt: string;
  }[];
  memories: {
    items: {
      id: string;
      projectId: string | null;
      kind: string;
      body: string;
      source: string;
      createdAt: string;
    }[];
    discoveryNotes: { id: string; projectId: string; note: string; createdAt: string }[];
    commitments: StaffLedger["commitments"];
    openRequests: StaffLedger["openRequests"];
  };
  aiGovernance: {
    handsOffProjects: { projectId: string; bookTitle: string; setAt: string }[];
    pendingProposals: {
      id: string;
      projectId: string;
      kind: string;
      aiNote: string | null;
      createdAt: string;
    }[];
    recentActions: {
      id: string;
      projectId: string;
      kind: string;
      decision: string;
      reason: string;
      createdAt: string;
    }[];
    recentHarnessRuns: {
      id: string;
      agent: string;
      projectId: string | null;
      status: string;
      stepsUsed: number;
      error: string | null;
      startedAt: string;
    }[];
  };
  leadNotes: {
    id: string;
    channel: string;
    body: string;
    authorName: string | null;
    createdAt: string;
  }[];
  leadEvents: {
    id: string;
    kind: string;
    summary: string;
    actorName: string | null;
    createdAt: string;
  }[];
};

const SEVERITY_WEIGHT: Record<AuditSeverity, number> = {
  critical: 25,
  warning: 10,
  info: 3,
};

/**
 * Pure deterministic audit findings engine shared by the Client Audit page and the AI Harness.
 */
export function computeClientAuditFindings(
  dossier: Omit<ClientAuditDossierDto, "audit">,
  now = new Date(),
): ClientAuditSummaryDto {
  const findings: ClientAuditFindingDto[] = [];
  const today = dateIn(businessTimeZone(), now);
  const pitchBlockReasons: string[] = [];

  for (const p of dossier.projects) {
    const hasMajor = p.concerns.some((c) => c.status === "open" && c.severity === "major");
    if (hasMajor) {
      const pb: PitchBlock = { projectId: p.id, bookTitle: p.bookTitle, reason: "major_concern" };
      pitchBlockReasons.push(`${pb.bookTitle} ${PITCH_BLOCK_LABELS[pb.reason]}`);
    } else if (p.health.rating === "red") {
      const pb: PitchBlock = { projectId: p.id, bookTitle: p.bookTitle, reason: "red_rating" };
      pitchBlockReasons.push(`${pb.bookTitle} ${PITCH_BLOCK_LABELS[pb.reason]}`);
    }
  }

  let arrearsCents = 0;
  let overdueInstallments = 0;
  if (dossier.financials) {
    arrearsCents = dossier.financials.arrearsCents;
    overdueInstallments = dossier.financials.overdueInstallmentCount;
    const fin = dossier.financials;

    if (fin.chargebackCents > 0) {
      const cbPayment = fin.payments.find((p) => p.kind === "chargeback" && p.approvalStatus === "approved");
      findings.push({
        id: "fin-chargeback",
        code: "CHARGEBACK_RECORDED",
        category: "financial",
        severity: "critical",
        title: `Chargeback recorded ($${(fin.chargebackCents / 100).toFixed(2)})`,
        detail: `Approved chargebacks total $${(fin.chargebackCents / 100).toFixed(2)} against $${(fin.collectedCents / 100).toFixed(2)} collected.`,
        detectedAt: cbPayment?.occurredAt,
        entity: cbPayment ? { kind: "payment", id: cbPayment.id } : undefined,
        recommendedAction: "Review chargeback evidence, freeze new upsells, and reconcile delivery records.",
        investigatePrompt: "Audit the chargeback payment and check all related emails, calls, and deliverables.",
      });
    }

    if (fin.arrearsCents > 0) {
      findings.push({
        id: "fin-arrears",
        code: "INSTALLMENTS_OVERDUE",
        category: "financial",
        severity: fin.overdueInstallmentCount >= 2 ? "critical" : "warning",
        title: `${fin.overdueInstallmentCount} overdue installment(s) ($${(fin.arrearsCents / 100).toFixed(2)})`,
        detail: `Scheduled installments past due before ${today} with no approved fulfilling payment.`,
        recommendedAction: "Follow up with billing/AM to collect overdue installments or update the payment plan.",
        investigatePrompt: "Audit overdue scheduled installments and recent client correspondence about billing.",
      });
    }

    const pendingPmDeals = fin.deals.filter((d) => d.status === "closed_won" && d.handoffStatus === "pending_pm");
    if (pendingPmDeals.length > 0) {
      findings.push({
        id: "fin-pending-pm",
        code: "DEAL_PENDING_PM",
        category: "financial",
        severity: "warning",
        title: `${pendingPmDeals.length} closed deal(s) awaiting PM provisioning`,
        detail: `Deal ${pendingPmDeals[0].dealNumber} is closed_won but still in pending_pm handoff status.`,
        entity: { kind: "deal", id: pendingPmDeals[0].id },
        recommendedAction: "Assign a Project Manager and provision the project from the Sales hub.",
        investigatePrompt: "Check deals awaiting PM provisioning and confirm whether onboarding has started.",
      });
    }

    const overrideDeals = fin.deals.filter((d) => d.pitchBlockOverrideReason);
    if (overrideDeals.length > 0) {
      findings.push({
        id: "fin-pitch-override",
        code: "PITCH_BLOCK_OVERRIDDEN",
        category: "financial",
        severity: "warning",
        title: `Upsell closed with pitch-block override`,
        detail: `Deal ${overrideDeals[0].dealNumber} overrode a pitch block: "${overrideDeals[0].pitchBlockOverrideReason}".`,
        entity: { kind: "deal", id: overrideDeals[0].id },
        recommendedAction: "Verify leadership approved this upsell override and that open concerns are being resolved.",
        investigatePrompt: "Audit deals with pitch-block overrides alongside open concerns and client sentiment.",
      });
    }

    if (fin.plansContractedCents > 0 && Math.abs(fin.contractedCents - fin.plansContractedCents) > 100) {
      findings.push({
        id: "fin-plan-variance",
        code: "DEAL_PLAN_VARIANCE",
        category: "financial",
        severity: "warning",
        title: "Deal vs. project plan value mismatch",
        detail: `Closed deals total $${(fin.contractedCents / 100).toFixed(2)} while active project plans total $${(fin.plansContractedCents / 100).toFixed(2)}.`,
        recommendedAction: "Reconcile deal items against agreed project plans.",
        investigatePrompt: "Reconcile closed deals against active project plans and payments to explain the variance.",
      });
    }
  }

  let unconfirmedPromises = 0;
  let openMajorConcerns = 0;
  for (const p of dossier.projects) {
    const major = p.concerns.filter((c) => c.status === "open" && c.severity === "major");
    openMajorConcerns += major.length;
    if (major.length > 0) {
      findings.push({
        id: `concern-major-${major[0].id}`,
        code: "OPEN_MAJOR_CONCERN",
        category: "health_voice",
        severity: "critical",
        title: `${major.length} open major concern(s) on ${p.bookTitle}`,
        detail: major[0].summary,
        detectedAt: major[0].createdAt,
        entity: { kind: "concern", id: major[0].id, projectId: p.id },
        recommendedAction: "Assign an owner and resolve the major concern before pitching any upsell.",
        investigatePrompt: `Investigate the open major concern on "${p.bookTitle}" and trace all related emails and calls.`,
      });
    } else if (p.health.rating === "red") {
      findings.push({
        id: `health-red-${p.id}`,
        code: "RED_HEALTH_RATING",
        category: "health_voice",
        severity: "critical",
        title: `"${p.bookTitle}" is rated Red`,
        detail: p.health.reason ?? "Latest relationship health rating is Red.",
        detectedAt: p.health.createdAt ?? undefined,
        recommendedAction: "Review recent client calls/emails and execute a recovery plan.",
        investigatePrompt: `Why is "${p.bookTitle}" rated Red? Summarize the root causes and timeline.`,
      });
    }

    if (p.handoff && p.handoff.promises.length > 0 && !p.handoff.promisesReviewedAt) {
      unconfirmedPromises += p.handoff.promises.length;
      findings.push({
        id: `promises-unreviewed-${p.id}`,
        code: "UNCONFIRMED_SPOKEN_PROMISES",
        category: "promises",
        severity: "warning",
        title: `Unreviewed sales promises on "${p.bookTitle}"`,
        detail: `${p.handoff.promises.length} written promise(s) in handoff (${p.handoff.status}) have not been reviewed/cleared for spoken confirmation.`,
        entity: { kind: "handoff", id: p.id, projectId: p.id },
        recommendedAction: "Review and clear spoken promises in the Handoff screen.",
        investigatePrompt: `Cross-check sales handoff promises on "${p.bookTitle}" against briefs, tasks, and emails.`,
      });
    }

    if (p.unreadFormAnswers > 0 || p.heldHandoffResponses > 0) {
      findings.push({
        id: `forms-held-${p.id}`,
        code: "UNREAD_OR_HELD_FORMS",
        category: "promises",
        severity: "info",
        title: `Unparsed or held form answers on "${p.bookTitle}"`,
        detail: `${p.unreadFormAnswers} unread brief answer(s), ${p.heldHandoffResponses} held handoff response(s).`,
        recommendedAction: "Inspect the submitted form responses and update book details manually if needed.",
        investigatePrompt: `Check unread brief answers and held form responses on "${p.bookTitle}".`,
      });
    }
  }

  for (const call of dossier.calls) {
    if (call.report && call.report.checks.some((c) => c.result === "fail")) {
      const failedChecks = call.report.checks.filter((c) => c.result === "fail").map((c) => c.label);
      findings.push({
        id: `call-qa-${call.id}`,
        code: "CALL_QA_CHECK_FAILED",
        category: "health_voice",
        severity: "warning",
        title: `Voice call QA check failed (${failedChecks.length} check${failedChecks.length === 1 ? "" : "s"})`,
        detail: failedChecks.length > 0 ? `Failed: ${failedChecks.join(", ")}` : "Call QA review did not pass.",
        detectedAt: call.createdAt,
        entity: { kind: "call", id: call.id, projectId: call.projectId },
        recommendedAction: "Inspect the call transcript and follow up with the client if any claim needs correction.",
        investigatePrompt: `Inspect call ${call.id} transcript and explain why the QA checks failed.`,
      });
      break;
    }
  }

  // Unanswered client email SLA
  let unansweredEmailHours: number | null = null;
  const nonAutoEmails = dossier.emails.filter((e) => !e.automatic);
  const latestNonAuto = nonAutoEmails[0];
  if (latestNonAuto && latestNonAuto.state === "received") {
    const ageHours = Math.max(0, Math.round((now.getTime() - new Date(latestNonAuto.occurredAt).getTime()) / 3_600_000));
    unansweredEmailHours = ageHours;
    if (ageHours >= 24) {
      findings.push({
        id: `email-unanswered-${latestNonAuto.id}`,
        code: "UNANSWERED_CLIENT_EMAIL",
        category: "delivery_comms",
        severity: ageHours >= 48 ? "critical" : "warning",
        title: `Latest client email unanswered for ${ageHours}h`,
        detail: `Subject: "${latestNonAuto.subject || "(no subject)"}"`,
        detectedAt: latestNonAuto.occurredAt,
        entity: { kind: "email", id: latestNonAuto.id },
        recommendedAction: "Respond to the client or review pending AI email drafts in Agent Inbox.",
        investigatePrompt: `Read the unanswered email "${latestNonAuto.subject}" and check if there is a pending draft or blocker.`,
      });
    }
  }

  const overdueClientTasks = dossier.tasks.overdueClientFacing;
  if (overdueClientTasks > 0) {
    const firstOverdue = dossier.tasks.items.find((t) => t.overdue && t.clientType);
    findings.push({
      id: "tasks-overdue-client",
      code: "OVERDUE_CLIENT_DELIVERABLES",
      category: "delivery_comms",
      severity: overdueClientTasks >= 3 ? "critical" : "warning",
      title: `${overdueClientTasks} overdue client-facing deliverable(s)`,
      detail: firstOverdue
        ? `Earliest: "${firstOverdue.title}" (${firstOverdue.bookTitle}, due ${firstOverdue.dueDate})`
        : "Client-facing deliverables have passed their due date.",
      entity: firstOverdue ? { kind: "card", id: firstOverdue.id, projectId: firstOverdue.projectId } : undefined,
      recommendedAction: "Unblock overdue deliverables or update client expectations proactively.",
      investigatePrompt: "List all overdue client-facing deliverables and identify what is blocking each one.",
    });
  }

  const pendingProposals = dossier.aiGovernance.pendingProposals.length;
  if (pendingProposals > 0) {
    const oldest = dossier.aiGovernance.pendingProposals[dossier.aiGovernance.pendingProposals.length - 1];
    findings.push({
      id: "ai-pending-proposals",
      code: "PENDING_AI_PROPOSALS",
      category: "ai_governance",
      severity: pendingProposals >= 3 ? "warning" : "info",
      title: `${pendingProposals} pending AI proposal(s) awaiting staff decision`,
      detail: oldest.aiNote ?? `Oldest pending proposal created ${oldest.createdAt.slice(0, 10)}.`,
      detectedAt: oldest.createdAt,
      entity: { kind: "proposal", id: oldest.id, projectId: oldest.projectId },
      recommendedAction: "Approve or reject pending AI drafts/proposals in Agent Inbox.",
      investigatePrompt: "Review pending AI proposals for this client and summarize what is waiting on staff approval.",
    });
  }

  const counts = {
    critical: findings.filter((f) => f.severity === "critical").length,
    warning: findings.filter((f) => f.severity === "warning").length,
    info: findings.filter((f) => f.severity === "info").length,
  };
  const riskScore = Math.min(
    100,
    findings.reduce((sum, f) => sum + SEVERITY_WEIGHT[f.severity], 0),
  );
  const overallStatus: AuditStatus =
    counts.critical > 0 || riskScore >= 50
      ? "critical"
      : counts.warning >= 2 || riskScore >= 20
        ? "at_risk"
        : counts.warning > 0 || counts.info > 0
          ? "watch"
          : "healthy";

  return {
    overallStatus,
    riskScore,
    counts,
    pitchBlocked: pitchBlockReasons.length > 0,
    pitchBlockReasons,
    slaMetrics: {
      unansweredEmailHours,
      overdueClientTasks,
      arrearsCents,
      overdueInstallments,
      openMajorConcerns,
      pendingProposals,
      unconfirmedPromises,
    },
    findings,
  };
}

/** Loads a comprehensive Client Audit dossier scoped to the actor's RBAC permissions. */
export async function getClientAuditDossier(
  db: Db,
  actorOrDto: Actor | StaffDto,
  clientId: string,
): Promise<ClientAuditDossierDto> {
  const actor = await ensureActor(db, actorOrDto);
  const id = parseId(clientId);

  const [exists] = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, id));
  if (!exists) throw new AppError(404, "Client not found");

  const leadVisibility = await visibleLeadsWhere(db, actor, "client_comms.read");
  const [clientRow] = await db
    .select({
      client: clients,
      brandId: brands.id,
      brandName: brands.name,
      brandSlug: brands.slug,
      brandColor: brands.color,
      ownerName: staffUsers.name,
    })
    .from(clients)
    .leftJoin(brands, eq(clients.brandId, brands.id))
    .leftJoin(staffUsers, eq(clients.ownerId, staffUsers.id))
    .where(leadVisibility ? and(eq(clients.id, id), leadVisibility) : eq(clients.id, id));

  if (!clientRow) {
    throw new AppError(403, "Your role does not have access to this client");
  }

  const projectRows = await db
    .select({
      id: projects.id,
      bookTitle: projects.bookTitle,
      stage: projects.stage,
      state: projects.state,
      endDate: projects.endDate,
      clientTargetDate: projects.clientTargetDate,
      pmId: projects.pmId,
      amId: projects.amId,
    })
    .from(projects)
    .where(eq(projects.clientId, id))
    .orderBy(desc(projects.createdAt));

  const projectIds = projectRows.map((p) => p.id);
  const bookTitleById = new Map(projectRows.map((p) => [p.id, p.bookTitle]));

  const [
    healthRows,
    concernRows,
    briefingRows,
    briefRows,
    handoffRows,
    formRespRows,
    handoffRespRows,
    taskRows,
    handsOffRows,
    proposalRows,
    actionRows,
    discoveryRows,
  ] =
    projectIds.length > 0
      ? await Promise.all([
          db.select().from(healthEvents).where(inArray(healthEvents.projectId, projectIds)).orderBy(desc(healthEvents.sequence)),
          db.select().from(concerns).where(inArray(concerns.projectId, projectIds)).orderBy(desc(concerns.createdAt)),
          db.select().from(projectBriefings).where(inArray(projectBriefings.projectId, projectIds)),
          db.select().from(briefs).where(inArray(briefs.projectId, projectIds)),
          db.select().from(handoffs).where(inArray(handoffs.projectId, projectIds)),
          db.select({ projectId: formResponses.projectId, unread: formResponses.unread }).from(formResponses).where(inArray(formResponses.projectId, projectIds)),
          db.select({ projectId: handoffResponses.projectId, held: handoffResponses.held }).from(handoffResponses).where(inArray(handoffResponses.projectId, projectIds)),
          db.select().from(tasks).where(inArray(tasks.projectId, projectIds)).orderBy(desc(tasks.createdAt)).limit(200),
          db.select().from(aiHandsOff).where(inArray(aiHandsOff.projectId, projectIds)),
          db.select().from(agentProposals).where(and(inArray(agentProposals.projectId, projectIds), eq(agentProposals.status, "pending"))).orderBy(desc(agentProposals.createdAt)).limit(40),
          db.select().from(aiActions).where(inArray(aiActions.projectId, projectIds)).orderBy(desc(aiActions.createdAt)).limit(40),
          db.select().from(discoveryNotes).where(inArray(discoveryNotes.projectId, projectIds)).orderBy(desc(discoveryNotes.createdAt)).limit(40),
        ])
      : [[], [], [], [], [], [], [], [], [], [], [], []];

  const [emailRows, callRows, fileRows, memoryRows, harnessRunRows, noteRows, eventRows, staffLedger] = await Promise.all([
    db
      .select({ email: emails, mailAccountAddress: mailAccounts.address })
      .from(emails)
      .leftJoin(mailAccounts, eq(emails.mailAccountId, mailAccounts.id))
      .where(eq(emails.clientId, id))
      .orderBy(desc(emails.occurredAt))
      .limit(100),
    db.select().from(agentSessions).where(eq(agentSessions.clientId, id)).orderBy(desc(agentSessions.createdAt)).limit(50),
    db.select().from(clientFiles).where(eq(clientFiles.clientId, id)).orderBy(desc(clientFiles.receivedAt)).limit(100),
    db
      .select()
      .from(clientMemories)
      .where(and(eq(clientMemories.clientId, id), isNull(clientMemories.removedAt)))
      .orderBy(desc(clientMemories.createdAt))
      .limit(60),
    db
      .select()
      .from(aiHarnessRuns)
      .where(eq(aiHarnessRuns.clientId, id))
      .orderBy(desc(aiHarnessRuns.startedAt))
      .limit(25),
    db.select().from(leadNotes).where(eq(leadNotes.clientId, id)).orderBy(desc(leadNotes.createdAt)).limit(30),
    db.select().from(leadEvents).where(eq(leadEvents.clientId, id)).orderBy(desc(leadEvents.createdAt)).limit(30),
    ledgerFor(db, { clientId: id, audience: "staff" }).catch(() => ({
      touchpoints: [],
      commitments: [],
      openRequests: [],
      preferences: [],
      notes: [],
      risks: [],
      proposalOutcomes: [],
    })),
  ]);

  const staffIds = [
    ...new Set([
      ...projectRows.flatMap((p) => [p.pmId, p.amId]),
      ...concernRows.map((c) => c.ownerId),
      ...taskRows.map((t) => t.assigneeId),
      ...noteRows.map((n) => n.authorId),
      ...eventRows.map((e) => e.actorId),
    ].filter((s): s is string => Boolean(s))),
  ];
  const staffMap = new Map<string, string>();
  if (staffIds.length > 0) {
    const staffRows = await db
      .select({ id: staffUsers.id, name: staffUsers.name })
      .from(staffUsers)
      .where(inArray(staffUsers.id, staffIds));
    for (const s of staffRows) staffMap.set(s.id, s.name);
  }

  let financials: ClientAuditDossierDto["financials"] = null;
  if (scopeOf(actor, "projects.financials.read")) {
    const [dealRows, paymentRows, planRows] = await Promise.all([
      db.select().from(deals).where(eq(deals.clientId, id)).orderBy(desc(deals.closedAt)),
      db
        .select({ payment: payments, modeName: paymentModes.name })
        .from(payments)
        .leftJoin(paymentModes, eq(payments.paymentModeId, paymentModes.id))
        .where(eq(payments.clientId, id))
        .orderBy(desc(payments.occurredAt)),
      projectIds.length > 0
        ? db.select().from(projectPlans).where(inArray(projectPlans.projectId, projectIds))
        : Promise.resolve([]),
    ]);

    const paymentIds = paymentRows.map((p) => p.payment.id);
    const dealIds = dealRows.map((d) => d.id);
    const [splitRows, docRows] = await Promise.all([
      paymentIds.length > 0
        ? db
            .select({
              paymentId: paymentSplits.paymentId,
              staffId: paymentSplits.staffId,
              staffName: staffUsers.name,
              roleAtSale: paymentSplits.roleAtSale,
              amountCents: paymentSplits.amountCents,
            })
            .from(paymentSplits)
            .innerJoin(staffUsers, eq(paymentSplits.staffId, staffUsers.id))
            .where(inArray(paymentSplits.paymentId, paymentIds))
        : Promise.resolve([]),
      dealIds.length > 0
        ? db
            .select({ dealId: paymentDocuments.dealId })
            .from(paymentDocuments)
            .where(inArray(paymentDocuments.dealId, dealIds))
        : Promise.resolve([]),
    ]);

    const docCountByDeal = new Map<string, number>();
    for (const d of docRows) {
      if (d.dealId) docCountByDeal.set(d.dealId, (docCountByDeal.get(d.dealId) ?? 0) + 1);
    }

    const splitsByPayment = new Map<
      string,
      { staffId: string; staffName: string; roleAtSale: string; amountCents: number }[]
    >();
    const repTotals = new Map<string, { staffId: string; staffName: string; amountCents: number }>();

    for (const s of splitRows) {
      const list = splitsByPayment.get(s.paymentId) ?? [];
      list.push({
        staffId: s.staffId,
        staffName: s.staffName,
        roleAtSale: s.roleAtSale,
        amountCents: s.amountCents,
      });
      splitsByPayment.set(s.paymentId, list);
    }

    const fulfilledScheduledIds = new Set(
      paymentRows
        .filter((p) => p.payment.approvalStatus === "approved" && p.payment.fulfillsPaymentId)
        .map((p) => p.payment.fulfillsPaymentId!),
    );
    const todayStr = dateIn(businessTimeZone(), new Date());

    let collectedCents = 0;
    let pendingCents = 0;
    let rejectedCount = 0;
    let refundedCents = 0;
    let chargebackCents = 0;
    let expenseCents = 0;
    let arrearsCents = 0;
    let overdueInstallmentCount = 0;
    let feeCents = 0;

    for (const { payment } of paymentRows) {
      if (payment.approvalStatus === "rejected") {
        rejectedCount += 1;
        continue;
      }
      if (payment.kind === "installment_scheduled") {
        if (
          payment.dueDate &&
          payment.dueDate < todayStr &&
          !fulfilledScheduledIds.has(payment.id)
        ) {
          arrearsCents += payment.amountCents;
          overdueInstallmentCount += 1;
        }
        continue;
      }
      if (payment.approvalStatus === "pending") {
        if (payment.kind === "front_sale" || payment.kind === "upsell") {
          pendingCents += payment.amountCents;
        }
        continue;
      }
      if (payment.kind === "front_sale" || payment.kind === "upsell") {
        collectedCents += payment.amountCents;
        feeCents += payment.processorFeeCents;
        for (const s of splitsByPayment.get(payment.id) ?? []) {
          const prev = repTotals.get(s.staffId) ?? {
            staffId: s.staffId,
            staffName: s.staffName,
            amountCents: 0,
          };
          prev.amountCents += s.amountCents;
          repTotals.set(s.staffId, prev);
        }
      } else if (payment.kind === "refund") {
        refundedCents += payment.amountCents;
      } else if (payment.kind === "chargeback") {
        chargebackCents += payment.amountCents;
      } else if (payment.kind === "expense") {
        expenseCents += payment.amountCents;
      }
    }

    const contractedCents = dealRows
      .filter((d) => d.status === "closed_won")
      .reduce((sum, d) => sum + d.grossAmountCents, 0);
    const plansContractedCents = planRows
      .filter((pl) => pl.status !== "cancelled")
      .reduce((sum, pl) => sum + (pl.agreedPriceCents ?? 0), 0);

    financials = {
      contractedCents,
      plansContractedCents,
      collectedCents,
      pendingCents,
      rejectedCount,
      refundedCents,
      chargebackCents,
      expenseCents,
      arrearsCents,
      overdueInstallmentCount,
      feeCents,
      netCents: collectedCents - refundedCents - chargebackCents - expenseCents - feeCents,
      outstandingCents: Math.max(0, contractedCents - collectedCents),
      deals: dealRows.map((d) => ({
        id: d.id,
        dealNumber: d.dealNumber,
        title: d.title,
        kind: d.kind,
        status: d.status,
        handoffStatus: d.handoffStatus,
        grossAmountCents: d.grossAmountCents,
        discountCents: d.discountCents,
        discountReason: d.discountReason,
        pitchBlockOverrideReason: d.pitchBlockOverrideReason,
        documentCount: docCountByDeal.get(d.id) ?? 0,
        closedAt: d.closedAt.toISOString(),
      })),
      payments: paymentRows.map(({ payment, modeName }) => ({
        id: payment.id,
        dealId: payment.dealId,
        kind: payment.kind,
        amountCents: payment.amountCents,
        processorFeeCents: payment.processorFeeCents,
        approvalStatus: payment.approvalStatus,
        dueDate: payment.dueDate,
        fulfillsPaymentId: payment.fulfillsPaymentId,
        reversesPaymentId: payment.reversesPaymentId,
        modeName: modeName ?? null,
        occurredAt: payment.occurredAt.toISOString(),
        splits: splitsByPayment.get(payment.id) ?? [],
      })),
      repSplits: [...repTotals.values()].sort((a, b) => b.amountCents - a.amountCents),
    };
  }

  const today = dateIn(businessTimeZone(), new Date());
  const openTasks = taskRows.filter((t) => !["approved", "completed", "cancelled"].includes(t.stage));
  const taskItems = taskRows.slice(0, 60).map((t) => ({
    id: t.id,
    projectId: t.projectId,
    bookTitle: bookTitleById.get(t.projectId) ?? "Book",
    title: t.title,
    stage: t.stage,
    clientType: t.clientType,
    dueDate: t.dueDate,
    waitingSince: t.waitingSince,
    overdue: isOverdue({ dueDate: t.dueDate, status: t.stage }, today),
    ownerName: staffMap.get(t.assigneeId) ?? null,
  }));

  const handsOffSet = new Set(handsOffRows.map((h) => h.projectId));

  const baseDossier: Omit<ClientAuditDossierDto, "audit"> = {
    client: {
      id: clientRow.client.id,
      name: clientRow.client.name,
      email: clientRow.client.email,
      phone: clientRow.client.phone,
      preferredChannel: clientRow.client.preferredChannel,
      status: clientRow.client.status,
      leadStage: clientRow.client.leadStage,
      nextFollowUpAt: clientRow.client.nextFollowUpAt?.toISOString() ?? null,
      source: clientRow.client.campaign ?? null,
      utmSource: clientRow.client.utmSource,
      utmCampaign: clientRow.client.campaign ?? null,
      brand: clientRow.brandId
        ? {
            id: clientRow.brandId,
            name: clientRow.brandName!,
            slug: clientRow.brandSlug!,
            color: clientRow.brandColor,
          }
        : null,
      owner: clientRow.client.ownerId
        ? { id: clientRow.client.ownerId, name: clientRow.ownerName ?? "Staff" }
        : null,
      doNotCallAt: clientRow.client.doNotCallAt?.toISOString() ?? null,
      createdAt: clientRow.client.createdAt.toISOString(),
      closedAt: clientRow.client.closedAt?.toISOString() ?? null,
    },
    financials,
    projects: projectRows.map((p) => {
      const latestHealth = healthRows.find((h) => h.projectId === p.id) ?? null;
      const projConcerns = concernRows.filter((c) => c.projectId === p.id);
      const openConcernSeverities = projConcerns
        .filter((c) => c.status === "open")
        .map((c) => ({ severity: c.severity as ConcernSeverity }));
      const computedRating = effectiveRating(
        (latestHealth?.rating as HealthRating | undefined) ?? null,
        openConcernSeverities,
      );
      const projBriefing = briefingRows.find((b) => b.projectId === p.id) ?? null;
      const projBriefs = briefRows.filter((b) => b.projectId === p.id);
      const projHandoff = handoffRows.find((h) => h.projectId === p.id) ?? null;
      const unreadFormAnswers = formRespRows
        .filter((r) => r.projectId === p.id)
        .reduce((sum, r) => sum + (r.unread?.length ?? 0), 0);
      const heldHandoffResponses = handoffRespRows.filter(
        (r) => r.projectId === p.id && Boolean(r.held),
      ).length;

      return {
        id: p.id,
        bookTitle: p.bookTitle,
        stage: p.stage,
        state: p.state,
        endDate: p.endDate,
        clientTargetDate: p.clientTargetDate,
        handsOff: handsOffSet.has(p.id),
        pm: p.pmId ? { id: p.pmId, name: staffMap.get(p.pmId) ?? "PM" } : null,
        am: p.amId ? { id: p.amId, name: staffMap.get(p.amId) ?? "AM" } : null,
        health: {
          rating: computedRating,
          recordedRating: (latestHealth?.rating as HealthRating | undefined) ?? null,
          reason: latestHealth?.reason ?? null,
          createdAt: latestHealth?.createdAt.toISOString() ?? null,
        },
        concerns: projConcerns.map((c) => ({
          id: c.id,
          summary: c.summary,
          severity: c.severity,
          status: c.status,
          source: c.source,
          ownerName: c.ownerId ? staffMap.get(c.ownerId) ?? null : null,
          createdAt: c.createdAt.toISOString(),
        })),
        briefing: projBriefing
          ? {
              summary: projBriefing.summary,
              priority: projBriefing.priority,
              risks: (projBriefing.risks ?? []).map((r) => `[${r.kind}] ${r.title}: ${r.detail}`),
              nextSteps: (projBriefing.nextSteps ?? []).map((n) => `${n.title}: ${n.detail}`),
              createdAt: projBriefing.createdAt.toISOString(),
            }
          : null,
        briefs: projBriefs.map((b) => ({
          type: b.type,
          status: b.status,
          submittedOn: b.submittedOn,
        })),
        unreadFormAnswers,
        heldHandoffResponses,
        handoff: projHandoff
          ? {
              status: projHandoff.status,
              promises: projHandoff.promises ?? [],
              spokenPromises: projHandoff.spokenPromises ?? [],
              promisesReviewedAt: projHandoff.promisesReviewedAt?.toISOString() ?? null,
              clientExpectations: projHandoff.clientExpectations,
            }
          : null,
      };
    }),
    tasks: {
      totalOpen: openTasks.length,
      overdueClientFacing: taskItems.filter((t) => t.overdue && Boolean(t.clientType)).length,
      waitingOnClient: openTasks.filter((t) => t.stage === "waiting" || t.stage === "on_hold").length,
      items: taskItems,
    },
    emails: emailRows.map(({ email, mailAccountAddress }) => ({
      id: email.id,
      projectId: email.projectId,
      mailAccountId: email.mailAccountId,
      mailAccountAddress: mailAccountAddress ?? null,
      state: email.state,
      address: email.address,
      subject: email.subject,
      body: email.body,
      heldBack: email.heldBack,
      senderVerified: email.senderVerified,
      automatic: email.automatic,
      occurredAt: email.occurredAt.toISOString(),
    })),
    calls: callRows.map((c) => ({
      id: c.id,
      projectId: c.projectId,
      flow: c.flow,
      direction: c.direction,
      connected: c.connected,
      stage: c.stage,
      verification: c.verification,
      digest: (c.digest as CallDigestDto | null) ?? null,
      report: (c.report as CallReport | null) ?? null,
      createdAt: c.createdAt.toISOString(),
      endedAt: c.endedAt?.toISOString() ?? null,
    })),
    files: fileRows.map((f) => ({
      id: f.id,
      projectId: f.projectId,
      name: f.name,
      source: f.source,
      contentType: f.contentType,
      sizeBytes: f.sizeBytes,
      inspectedAt: f.inspectedAt?.toISOString() ?? null,
      summary: f.summary,
      receivedAt: f.receivedAt.toISOString(),
    })),
    memories: {
      items: memoryRows.map((m) => ({
        id: m.id,
        projectId: m.sourceProjectId,
        kind: "memory",
        body: m.note,
        source: "staff",
        createdAt: m.createdAt.toISOString(),
      })),
      discoveryNotes: discoveryRows.map((n) => ({
        id: n.id,
        projectId: n.projectId,
        note: n.text,
        createdAt: n.createdAt.toISOString(),
      })),
      commitments: staffLedger.commitments,
      openRequests: staffLedger.openRequests,
    },
    aiGovernance: {
      handsOffProjects: handsOffRows.map((h) => ({
        projectId: h.projectId,
        bookTitle: bookTitleById.get(h.projectId) ?? "Book",
        setAt: h.setAt.toISOString(),
      })),
      pendingProposals: proposalRows.map((p) => ({
        id: p.id,
        projectId: p.projectId,
        kind: p.payload.kind,
        aiNote: p.aiNote,
        createdAt: p.createdAt.toISOString(),
      })),
      recentActions: actionRows.map((a) => ({
        id: a.id,
        projectId: a.projectId ?? "",
        kind: a.kind,
        decision: a.decision,
        reason: a.reason ?? "",
        createdAt: a.createdAt.toISOString(),
      })),
      recentHarnessRuns: harnessRunRows.map((r) => ({
        id: r.id,
        agent: r.agent,
        projectId: r.projectId,
        status: r.status,
        stepsUsed: r.stepsUsed,
        error: r.error,
        startedAt: r.startedAt.toISOString(),
      })),
    },
    leadNotes: noteRows.map((n) => ({
      id: n.id,
      channel: n.channel,
      body: n.body,
      authorName: n.authorId ? staffMap.get(n.authorId) ?? null : null,
      createdAt: n.createdAt.toISOString(),
    })),
    leadEvents: eventRows.map((e) => ({
      id: e.id,
      kind: e.kind,
      summary: e.summary,
      actorName: e.actorId ? staffMap.get(e.actorId) ?? null : null,
      createdAt: e.createdAt.toISOString(),
    })),
  };

  return {
    ...baseDossier,
    audit: computeClientAuditFindings(baseDossier),
  };
}
