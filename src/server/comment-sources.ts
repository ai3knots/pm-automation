// Validates AI-emitted source citations against real records on the project.
// Cross-project or fabricated IDs are dropped silently; quotes are screened.
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../db/client";
import {
  agentSessions,
  agentProposals,
  briefs,
  clientFiles,
  clientMemories,
  comments,
  concerns,
  deals,
  emails,
  handoffs,
  leadNotes,
  payments,
  projects,
  tasks,
} from "../db/schema";
import { FLOW_LABELS } from "../lib/agent";
import type { AuditCitation, CommentSource, SourceRef } from "../lib/comment-sources";
import { dateIn, formatDate } from "../lib/dates";
import { BRIEF_TYPES, BRIEF_TYPE_LABELS } from "../lib/intake";
import { sensitiveIn } from "../lib/screen";
import { businessTimeZone } from "./time-zone";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanQuote(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().slice(0, 200);
  if (!trimmed || sensitiveIn(trimmed).length > 0) return undefined;
  return trimmed;
}

/** Resolves each candidate source reference against `projectId`, dropping invalid or duplicate entries. */
export async function verifyCommentSources(
  db: Db,
  projectId: string,
  refs: SourceRef[],
): Promise<CommentSource[]> {
  if (refs.length === 0) return [];
  const zone = businessTimeZone();
  const seen = new Set<string>();
  const verified: CommentSource[] = [];

  for (const ref of refs) {
    const quote = cleanQuote(ref.quote);
    if (ref.kind === "call") {
      if (!UUID.test(ref.sessionId)) continue;
      const key = `call:${ref.sessionId}`;
      if (seen.has(key)) continue;
      const [session] = await db
        .select({ id: agentSessions.id, flow: agentSessions.flow, createdAt: agentSessions.createdAt })
        .from(agentSessions)
        .where(and(eq(agentSessions.id, ref.sessionId), eq(agentSessions.projectId, projectId)));
      if (!session) continue;
      seen.add(key);
      verified.push({
        kind: "call",
        sessionId: session.id,
        label: `${FLOW_LABELS[session.flow]} (${formatDate(dateIn(zone, session.createdAt))})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "email") {
      if (!UUID.test(ref.emailId)) continue;
      const key = `email:${ref.emailId}`;
      if (seen.has(key)) continue;
      const [mail] = await db
        .select({ id: emails.id, subject: emails.subject, occurredAt: emails.occurredAt })
        .from(emails)
        .where(and(eq(emails.id, ref.emailId), eq(emails.projectId, projectId)));
      if (!mail) continue;
      seen.add(key);
      const subject = mail.subject.trim() || "Email";
      const safeSubject = sensitiveIn(subject).length > 0 ? "Client email" : subject.slice(0, 60);
      verified.push({
        kind: "email",
        emailId: mail.id,
        label: `Email: ${safeSubject} (${formatDate(dateIn(zone, mail.occurredAt))})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "brief") {
      const key = `brief:${ref.briefType}`;
      if (seen.has(key)) continue;
      const [brief] = await db
        .select({ id: briefs.id })
        .from(briefs)
        .where(and(eq(briefs.projectId, projectId), eq(briefs.type, ref.briefType)));
      if (!brief) continue;
      seen.add(key);
      verified.push({
        kind: "brief",
        briefType: ref.briefType,
        label: BRIEF_TYPE_LABELS[ref.briefType],
        ...(quote ? { quote } : {}),
      });
    } else {
      const key = "handoff";
      if (seen.has(key)) continue;
      const [handoff] = await db
        .select({ projectId: handoffs.projectId })
        .from(handoffs)
        .where(eq(handoffs.projectId, projectId));
      if (!handoff) continue;
      seen.add(key);
      verified.push({
        kind: "handoff",
        label: "Sales handoff",
        ...(quote ? { quote } : {}),
      });
    }
  }
  return verified;
}

export const auditCitationRef = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("call"),
    sessionId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("email"),
    emailId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("brief"),
    briefType: z.enum(BRIEF_TYPES),
    projectId: z.string().min(1).max(60).optional(),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("handoff"),
    projectId: z.string().min(1).max(60).optional(),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("file"),
    fileId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("card"),
    taskId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("payment"),
    paymentId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("deal"),
    dealId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("concern"),
    concernId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("proposal"),
    proposalId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("comment"),
    commentId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("lead_note"),
    noteId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("memory"),
    memoryId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
]);
export type AuditCitationRef = z.infer<typeof auditCitationRef>;

export type AuditCitationScope = {
  clientId: string;
  projectId?: string | null;
  canReadFinancials?: boolean;
};

/**
 * Verifies Client Audit assistant citations against `clientId` (and optional `projectId`),
 * hydrating human-readable labels and screening quotes with `sensitiveIn`.
 */
export async function verifyAuditCitations(
  db: Db,
  scope: AuditCitationScope,
  refs: unknown[],
): Promise<AuditCitation[]> {
  if (refs.length === 0) return [];
  const zone = businessTimeZone();
  const seen = new Set<string>();
  const verified: AuditCitation[] = [];

  for (const rawRef of refs) {
    const parsed = auditCitationRef.safeParse(rawRef);
    if (!parsed.success) continue;
    const ref = parsed.data;
    const quote = cleanQuote(ref.quote);

    if (ref.kind === "call") {
      if (!UUID.test(ref.sessionId)) continue;
      const key = `call:${ref.sessionId}`;
      if (seen.has(key)) continue;
      const [session] = await db
        .select({
          id: agentSessions.id,
          projectId: agentSessions.projectId,
          flow: agentSessions.flow,
          createdAt: agentSessions.createdAt,
        })
        .from(agentSessions)
        .where(
          and(
            eq(agentSessions.id, ref.sessionId),
            eq(agentSessions.clientId, scope.clientId),
            scope.projectId ? eq(agentSessions.projectId, scope.projectId) : undefined,
          ),
        );
      if (!session) continue;
      seen.add(key);
      verified.push({
        kind: "call",
        sessionId: session.id,
        projectId: session.projectId,
        label: `${FLOW_LABELS[session.flow]} (${formatDate(dateIn(zone, session.createdAt))})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "email") {
      if (!UUID.test(ref.emailId)) continue;
      const key = `email:${ref.emailId}`;
      if (seen.has(key)) continue;
      const [mail] = await db
        .select({ id: emails.id, subject: emails.subject, occurredAt: emails.occurredAt })
        .from(emails)
        .where(and(eq(emails.id, ref.emailId), eq(emails.clientId, scope.clientId)));
      if (!mail) continue;
      seen.add(key);
      const subject = mail.subject.trim() || "Email";
      const safeSubject = sensitiveIn(subject).length > 0 ? "Client email" : subject.slice(0, 60);
      verified.push({
        kind: "email",
        emailId: mail.id,
        label: `Email: ${safeSubject} (${formatDate(dateIn(zone, mail.occurredAt))})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "brief") {
      const targetProjectId = ref.projectId && UUID.test(ref.projectId) ? ref.projectId : scope.projectId ?? undefined;
      const [brief] = await db
        .select({ id: briefs.id, projectId: briefs.projectId })
        .from(briefs)
        .innerJoin(projects, eq(briefs.projectId, projects.id))
        .where(
          and(
            eq(projects.clientId, scope.clientId),
            eq(briefs.type, ref.briefType),
            targetProjectId ? eq(briefs.projectId, targetProjectId) : undefined,
          ),
        )
        .limit(1);
      if (!brief) continue;
      const key = `brief:${ref.briefType}:${brief.projectId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      verified.push({
        kind: "brief",
        briefType: ref.briefType,
        projectId: brief.projectId,
        label: BRIEF_TYPE_LABELS[ref.briefType],
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "handoff") {
      const targetProjectId = ref.projectId && UUID.test(ref.projectId) ? ref.projectId : scope.projectId ?? undefined;
      const [handoff] = await db
        .select({ projectId: handoffs.projectId })
        .from(handoffs)
        .innerJoin(projects, eq(handoffs.projectId, projects.id))
        .where(
          and(
            eq(projects.clientId, scope.clientId),
            targetProjectId ? eq(handoffs.projectId, targetProjectId) : undefined,
          ),
        )
        .limit(1);
      if (!handoff) continue;
      const key = `handoff:${handoff.projectId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      verified.push({
        kind: "handoff",
        projectId: handoff.projectId,
        label: "Sales handoff",
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "file") {
      if (!UUID.test(ref.fileId)) continue;
      const key = `file:${ref.fileId}`;
      if (seen.has(key)) continue;
      const [file] = await db
        .select({ id: clientFiles.id, name: clientFiles.name, projectId: clientFiles.projectId })
        .from(clientFiles)
        .where(and(eq(clientFiles.id, ref.fileId), eq(clientFiles.clientId, scope.clientId)));
      if (!file) continue;
      seen.add(key);
      const safeName = sensitiveIn(file.name).length > 0 ? "Client file" : file.name.slice(0, 60);
      verified.push({
        kind: "file",
        fileId: file.id,
        projectId: file.projectId ?? scope.projectId ?? "",
        label: `File: ${safeName}`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "card") {
      if (!UUID.test(ref.taskId)) continue;
      const key = `card:${ref.taskId}`;
      if (seen.has(key)) continue;
      const [card] = await db
        .select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId })
        .from(tasks)
        .innerJoin(projects, eq(tasks.projectId, projects.id))
        .where(
          and(
            eq(tasks.id, ref.taskId),
            eq(projects.clientId, scope.clientId),
            scope.projectId ? eq(tasks.projectId, scope.projectId) : undefined,
          ),
        );
      if (!card) continue;
      seen.add(key);
      const safeTitle = sensitiveIn(card.title).length > 0 ? "Task card" : card.title.slice(0, 60);
      verified.push({
        kind: "card",
        taskId: card.id,
        projectId: card.projectId,
        label: `Card: ${safeTitle}`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "payment") {
      if (!scope.canReadFinancials) continue;
      if (!UUID.test(ref.paymentId)) continue;
      const key = `payment:${ref.paymentId}`;
      if (seen.has(key)) continue;
      const [payment] = await db
        .select({
          id: payments.id,
          amountCents: payments.amountCents,
          kind: payments.kind,
          currency: payments.currency,
        })
        .from(payments)
        .where(and(eq(payments.id, ref.paymentId), eq(payments.clientId, scope.clientId)));
      if (!payment) continue;
      seen.add(key);
      const amount = (payment.amountCents / 100).toFixed(2);
      verified.push({
        kind: "payment",
        paymentId: payment.id,
        clientId: scope.clientId,
        label: `Payment: ${payment.currency} ${amount} (${payment.kind})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "deal") {
      if (!scope.canReadFinancials) continue;
      if (!UUID.test(ref.dealId)) continue;
      const key = `deal:${ref.dealId}`;
      if (seen.has(key)) continue;
      const [deal] = await db
        .select({
          id: deals.id,
          dealNumber: deals.dealNumber,
          grossAmountCents: deals.grossAmountCents,
          currency: deals.currency,
          status: deals.status,
        })
        .from(deals)
        .where(and(eq(deals.id, ref.dealId), eq(deals.clientId, scope.clientId)));
      if (!deal) continue;
      seen.add(key);
      const amount = (deal.grossAmountCents / 100).toFixed(2);
      verified.push({
        kind: "deal",
        dealId: deal.id,
        clientId: scope.clientId,
        label: `Deal ${deal.dealNumber}: ${deal.currency} ${amount} (${deal.status})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "concern") {
      if (!UUID.test(ref.concernId)) continue;
      const key = `concern:${ref.concernId}`;
      if (seen.has(key)) continue;
      const [concern] = await db
        .select({
          id: concerns.id,
          projectId: concerns.projectId,
          severity: concerns.severity,
          summary: concerns.summary,
        })
        .from(concerns)
        .innerJoin(projects, eq(concerns.projectId, projects.id))
        .where(
          and(
            eq(concerns.id, ref.concernId),
            eq(projects.clientId, scope.clientId),
            scope.projectId ? eq(concerns.projectId, scope.projectId) : undefined,
          ),
        );
      if (!concern) continue;
      seen.add(key);
      const safeSummary =
        sensitiveIn(concern.summary).length > 0 ? "Client concern" : concern.summary.slice(0, 60);
      verified.push({
        kind: "concern",
        concernId: concern.id,
        projectId: concern.projectId,
        label: `Concern [${concern.severity}]: ${safeSummary}`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "proposal") {
      if (!UUID.test(ref.proposalId)) continue;
      const key = `proposal:${ref.proposalId}`;
      if (seen.has(key)) continue;
      const [proposal] = await db
        .select({
          id: agentProposals.id,
          projectId: agentProposals.projectId,
          status: agentProposals.status,
        })
        .from(agentProposals)
        .innerJoin(projects, eq(agentProposals.projectId, projects.id))
        .where(
          and(
            eq(agentProposals.id, ref.proposalId),
            eq(projects.clientId, scope.clientId),
            scope.projectId ? eq(agentProposals.projectId, scope.projectId) : undefined,
          ),
        );
      if (!proposal) continue;
      seen.add(key);
      verified.push({
        kind: "proposal",
        proposalId: proposal.id,
        projectId: proposal.projectId,
        label: `AI Proposal (${proposal.status})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "comment") {
      if (!UUID.test(ref.commentId)) continue;
      const key = `comment:${ref.commentId}`;
      if (seen.has(key)) continue;
      const [comment] = await db
        .select({
          id: comments.id,
          taskId: comments.taskId,
          projectId: tasks.projectId,
          taskTitle: tasks.title,
          createdAt: comments.createdAt,
        })
        .from(comments)
        .innerJoin(tasks, eq(comments.taskId, tasks.id))
        .innerJoin(projects, eq(tasks.projectId, projects.id))
        .where(
          and(
            eq(comments.id, ref.commentId),
            eq(projects.clientId, scope.clientId),
            scope.projectId ? eq(tasks.projectId, scope.projectId) : undefined,
          ),
        );
      if (!comment) continue;
      seen.add(key);
      const safeTitle =
        sensitiveIn(comment.taskTitle).length > 0 ? "card" : comment.taskTitle.slice(0, 40);
      verified.push({
        kind: "comment",
        commentId: comment.id,
        taskId: comment.taskId,
        projectId: comment.projectId,
        label: `Comment on ${safeTitle} (${formatDate(dateIn(zone, comment.createdAt))})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "lead_note") {
      if (!UUID.test(ref.noteId)) continue;
      const key = `lead_note:${ref.noteId}`;
      if (seen.has(key)) continue;
      const [note] = await db
        .select({
          id: leadNotes.id,
          channel: leadNotes.channel,
          createdAt: leadNotes.createdAt,
        })
        .from(leadNotes)
        .where(and(eq(leadNotes.id, ref.noteId), eq(leadNotes.clientId, scope.clientId)));
      if (!note) continue;
      seen.add(key);
      verified.push({
        kind: "lead_note",
        noteId: note.id,
        clientId: scope.clientId,
        label: `Lead Note (${note.channel}, ${formatDate(dateIn(zone, note.createdAt))})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "memory") {
      if (!UUID.test(ref.memoryId)) continue;
      const key = `memory:${ref.memoryId}`;
      if (seen.has(key)) continue;
      const [mem] = await db
        .select({
          id: clientMemories.id,
          createdAt: clientMemories.createdAt,
        })
        .from(clientMemories)
        .where(and(eq(clientMemories.id, ref.memoryId), eq(clientMemories.clientId, scope.clientId)));
      if (!mem) continue;
      seen.add(key);
      verified.push({
        kind: "memory",
        memoryId: mem.id,
        clientId: scope.clientId,
        label: `Client Memory (${formatDate(dateIn(zone, mem.createdAt))})`,
        ...(quote ? { quote } : {}),
      });
    }
  }
  return verified;
}
