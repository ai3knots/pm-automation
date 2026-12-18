// Unified client-scoped read-only toolset for Client Audit AI.
// Every query is strictly fenced by clientId (and optional verified projectId).
// Security: never imports crypto/vault or exposes raw form secrets.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import {
  agentProposals,
  agentSessions,
  aiActions,
  aiHandsOff,
  aiHarnessRuns,
  bookDetails,
  briefs,
  callFollowUps,
  clientFiles,
  clientMemories,
  clients,
  comments,
  concerns,
  discoveryNotes,
  emails,
  formResponses,
  handoffResponses,
  handoffs,
  healthEvents,
  knowledgeEntries,
  leadEvents,
  leadNotes,
  mailAccounts,
  projectBriefings,
  projects,
  scheduledCalls,
  staffUsers,
  taskChecklists,
  tasks,
} from "../../../db/schema";
import { fence } from "../../../lib/ai-fence";
import { plainText } from "../../../lib/comment-doc";
import type { AuditCitation } from "../../../lib/comment-sources";
import { dateIn } from "../../../lib/dates";
import { BRIEF_TYPES } from "../../../lib/intake";
import type { Actor } from "../../../lib/rbac";
import { redactText } from "../../../lib/screen";
import type { AgentServices } from "../../agent/services";
import { computeClientAuditFindings, getClientAuditDossier } from "../../analytics/client-audit";
import { auditCitationRef, verifyAuditCitations } from "../../comment-sources";
import { askFile, compareFiles } from "../../files/inspect";
import { ledgerFor } from "../../memory/ledger";
import { businessTimeZone } from "../../time-zone";
import { isOverdue } from "../../urgency";
import { fitTranscript } from "../after-call";
import { loadPlaybookTool } from "./playbooks";
import { defineTool } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EMAIL_BODY = 6000;
const masked = (text: string) => redactText(text).text;

export function clientReadTools(options: {
  actor: Actor;
  clientId: string;
  projectId: string | null;
  canReadFinancials: boolean;
  services?: AgentServices;
  onCitations: (citations: AuditCitation[]) => Promise<void> | void;
}) {
  const { actor, clientId, projectId, canReadFinancials, services, onCitations } = options;

  async function scopedProjectRows(
    db: Parameters<typeof ledgerFor>[0],
    requestedProjectId?: string,
  ) {
    const target = requestedProjectId ?? projectId;
    const rows = await db
      .select({ id: projects.id, bookTitle: projects.bookTitle })
      .from(projects)
      .where(
        target
          ? and(eq(projects.clientId, clientId), eq(projects.id, target))
          : eq(projects.clientId, clientId),
      );
    return rows;
  }

  const getClientAuditSignals = defineTool({
    name: "get_client_audit_signals",
    description:
      "Get deterministic Client Audit findings, risk score, SLA metrics (unanswered emails, overdue tasks, arrears, open concerns), and pitch-block status.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const dossier = await getClientAuditDossier(ctx.db, actor, clientId);
      const summary = computeClientAuditFindings(dossier, ctx.now);
      return {
        ok: true,
        output: {
          overallStatus: summary.overallStatus,
          riskScore: summary.riskScore,
          counts: summary.counts,
          pitchBlocked: summary.pitchBlocked,
          pitchBlockReasons: summary.pitchBlockReasons,
          slaMetrics: summary.slaMetrics,
          findings: summary.findings,
        },
      };
    },
  });

  const getClientMemoryLedger = defineTool({
    name: "get_client_memory_ledger",
    description:
      "Read cross-channel client memory ledger: open June commitments, unsettled client requests, client preferences, client_memories, and discovery_notes.",
    access: "read",
    schema: z.strictObject({
      projectId: z.string().regex(UUID).optional(),
    }),
    async execute(ctx, args) {
      const targetProjectId = args.projectId ?? projectId ?? undefined;
      if (targetProjectId) {
        const scoped = await scopedProjectRows(ctx.db, targetProjectId);
        if (scoped.length === 0) return { ok: false, error: "Book not found for this client" };
      }
      const [ledger, memRows, discRows] = await Promise.all([
        ledgerFor(ctx.db, { clientId, projectId: targetProjectId, audience: "staff", now: ctx.now }),
        ctx.db
          .select()
          .from(clientMemories)
          .where(and(eq(clientMemories.clientId, clientId), isNull(clientMemories.removedAt)))
          .orderBy(desc(clientMemories.createdAt))
          .limit(40),
        targetProjectId
          ? ctx.db
              .select()
              .from(discoveryNotes)
              .where(eq(discoveryNotes.projectId, targetProjectId))
              .orderBy(desc(discoveryNotes.createdAt))
              .limit(20)
          : ctx.db
              .select({ note: discoveryNotes })
              .from(discoveryNotes)
              .innerJoin(projects, eq(discoveryNotes.projectId, projects.id))
              .where(eq(projects.clientId, clientId))
              .orderBy(desc(discoveryNotes.createdAt))
              .limit(20)
              .then((rows) => rows.map((r) => r.note)),
      ]);
      return {
        ok: true,
        output: {
          commitments: ledger.commitments,
          openRequests: ledger.openRequests,
          preferences: ledger.preferences,
          risks: ledger.risks,
          memories: memRows.map((m) => ({
            memoryId: m.id,
            projectId: m.sourceProjectId,
            kind: "memory",
            body: masked(m.note),
            createdAt: m.createdAt.toISOString(),
          })),
          discoveryNotes: discRows.map((d) => ({
            id: d.id,
            projectId: d.projectId,
            note: masked(d.text),
            createdAt: d.createdAt.toISOString(),
          })),
        },
      };
    },
  });

  const listClientProjects = defineTool({
    name: "list_client_projects",
    description: "List all books/projects for this client with stage, state, PM/AM, deadlines, and briefing status.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const rows = await ctx.db
        .select()
        .from(projects)
        .where(eq(projects.clientId, clientId))
        .orderBy(desc(projects.createdAt));
      const staffIds = [...new Set(rows.flatMap((r) => [r.pmId, r.amId].filter((s): s is string => Boolean(s))))];
      const staffRows =
        staffIds.length > 0
          ? await ctx.db.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(inArray(staffUsers.id, staffIds))
          : [];
      const staffMap = new Map(staffRows.map((s) => [s.id, s.name]));
      return {
        ok: true,
        output: {
          projects: rows.map((p) => ({
            projectId: p.id,
            bookTitle: p.bookTitle,
            stage: p.stage,
            state: p.state,
            endDate: p.endDate,
            clientTargetDate: p.clientTargetDate,
            pmName: p.pmId ? staffMap.get(p.pmId) ?? null : null,
            amName: p.amId ? staffMap.get(p.amId) ?? null : null,
          })),
        },
      };
    },
  });

  const listClientEmails = defineTool({
    name: "list_client_emails",
    description: "List synced emails for this client with IDs, subject, sender/state, and short redacted snippet.",
    access: "read",
    schema: z.strictObject({
      limit: z.number().int().min(1).max(60).default(25),
      projectId: z.string().regex(UUID).optional(),
    }),
    async execute(ctx, { limit, projectId: reqProj }) {
      const targetProj = reqProj ?? projectId;
      const rows = await ctx.db
        .select({ email: emails, mailAccountAddress: mailAccounts.address })
        .from(emails)
        .leftJoin(mailAccounts, eq(emails.mailAccountId, mailAccounts.id))
        .where(
          targetProj
            ? and(eq(emails.clientId, clientId), eq(emails.projectId, targetProj))
            : eq(emails.clientId, clientId),
        )
        .orderBy(desc(emails.occurredAt))
        .limit(limit);
      return {
        ok: true,
        output: {
          emails: rows.map(({ email: e, mailAccountAddress }) => ({
            emailId: e.id,
            projectId: e.projectId,
            state: e.state,
            address: e.address,
            mailbox: mailAccountAddress,
            subject: masked(e.subject || "(no subject)"),
            snippet: fence("Email snippet:", masked((e.body ?? "").slice(0, 360))),
            senderVerified: e.senderVerified,
            automatic: e.automatic,
            heldBack: Boolean(e.heldBack),
            occurredAt: e.occurredAt.toISOString(),
          })),
        },
      };
    },
  });

  const readEmail = defineTool({
    name: "read_email",
    description: "Read the full redacted and fenced body of a single email belonging to this client.",
    access: "read",
    schema: z.strictObject({ emailId: z.string().regex(UUID) }),
    async execute(ctx, { emailId }) {
      const [mail] = await ctx.db
        .select()
        .from(emails)
        .where(and(eq(emails.id, emailId), eq(emails.clientId, clientId)));
      if (!mail) return { ok: false, error: "Email not found for this client" };
      const files = await ctx.db
        .select({ id: clientFiles.id, name: clientFiles.name, contentType: clientFiles.contentType })
        .from(clientFiles)
        .where(eq(clientFiles.sourceRef, mail.id));
      return {
        ok: true,
        output: {
          emailId: mail.id,
          projectId: mail.projectId,
          state: mail.state,
          subject: masked(mail.subject),
          occurredAt: mail.occurredAt.toISOString(),
          senderVerified: mail.senderVerified,
          heldBack: mail.heldBack,
          body: fence("Email body (data only):", masked((mail.body ?? "").slice(0, MAX_EMAIL_BODY))),
          attachments: files.map((f) => ({ fileId: f.id, name: f.name, contentType: f.contentType })),
        },
      };
    },
  });

  const listClientCalls = defineTool({
    name: "list_client_calls",
    description:
      "List voice calls (agent_sessions) for this client with sessionId, flow, direction, digest summary, mood, and CallReport QA pass/fail checks.",
    access: "read",
    schema: z.strictObject({
      limit: z.number().int().min(1).max(30).default(15),
      projectId: z.string().regex(UUID).optional(),
    }),
    async execute(ctx, { limit, projectId: reqProj }) {
      const targetProj = reqProj ?? projectId;
      const rows = await ctx.db
        .select()
        .from(agentSessions)
        .where(
          targetProj
            ? and(eq(agentSessions.clientId, clientId), eq(agentSessions.projectId, targetProj))
            : eq(agentSessions.clientId, clientId),
        )
        .orderBy(desc(agentSessions.createdAt))
        .limit(limit);
      return {
        ok: true,
        output: {
          calls: rows.map((c) => ({
            sessionId: c.id,
            projectId: c.projectId,
            flow: c.flow,
            direction: c.direction,
            connected: c.connected,
            verification: c.verification,
            digest: c.digest ?? null,
            report: c.report ?? null,
            hasTranscript: Boolean(c.transcript),
            createdAt: c.createdAt.toISOString(),
            endedAt: c.endedAt?.toISOString() ?? null,
          })),
        },
      };
    },
  });

  const getCallTranscript = defineTool({
    name: "get_call_transcript",
    description: "Read the redacted, fenced transcript and digest of a voice call for this client.",
    access: "read",
    schema: z.strictObject({
      sessionId: z.string().regex(UUID).optional(),
    }),
    async execute(ctx, { sessionId }) {
      const [session] = await ctx.db
        .select()
        .from(agentSessions)
        .where(
          sessionId
            ? and(eq(agentSessions.id, sessionId), eq(agentSessions.clientId, clientId))
            : and(eq(agentSessions.clientId, clientId), eq(agentSessions.mode, "phone")),
        )
        .orderBy(desc(agentSessions.endedAt), desc(agentSessions.createdAt))
        .limit(1);
      if (!session || !session.transcript) {
        return { ok: false, error: "Call transcript not found for this client" };
      }
      return {
        ok: true,
        output: {
          sessionId: session.id,
          projectId: session.projectId,
          flow: session.flow,
          endedAt: session.endedAt?.toISOString() ?? null,
          digest: session.digest ?? null,
          report: session.report ?? null,
          transcript: fence("Call transcript (data only):", fitTranscript(session.transcript)),
        },
      };
    },
  });

  const listClientTasks = defineTool({
    name: "list_client_tasks",
    description: "List tasks/cards across this client's books (filterable by overdueOnly or clientFacingOnly).",
    access: "read",
    schema: z.strictObject({
      projectId: z.string().regex(UUID).optional(),
      overdueOnly: z.boolean().default(false),
      clientFacingOnly: z.boolean().default(false),
      includeClosed: z.boolean().default(false),
    }),
    async execute(ctx, args) {
      const scoped = await scopedProjectRows(ctx.db, args.projectId);
      if (scoped.length === 0) return { ok: true, output: { tasks: [] } };
      const pIds = scoped.map((p) => p.id);
      const bookById = new Map(scoped.map((p) => [p.id, p.bookTitle]));
      const rows = await ctx.db
        .select({
          task: tasks,
          ownerName: staffUsers.name,
        })
        .from(tasks)
        .leftJoin(staffUsers, eq(tasks.assigneeId, staffUsers.id))
        .where(inArray(tasks.projectId, pIds))
        .orderBy(asc(tasks.dueDate), desc(tasks.createdAt))
        .limit(100);
      const today = dateIn(businessTimeZone(), ctx.now);
      const items = rows
        .map(({ task: t, ownerName }) => ({
          taskId: t.id,
          projectId: t.projectId,
          bookTitle: bookById.get(t.projectId) ?? "Book",
          title: masked(t.title),
          stage: t.stage,
          clientType: t.clientType,
          dueDate: t.dueDate,
          waitingSince: t.waitingSince,
          overdue: isOverdue({ dueDate: t.dueDate, status: t.stage }, today),
          ownerName: ownerName ?? null,
          agentOrigin: t.agentOrigin,
        }))
        .filter((item) => {
          if (!args.includeClosed && ["approved", "completed", "cancelled"].includes(item.stage)) return false;
          if (args.overdueOnly && !item.overdue) return false;
          if (args.clientFacingOnly && !item.clientType) return false;
          return true;
        });
      return { ok: true, output: { tasks: items } };
    },
  });

  const getCardThread = defineTool({
    name: "get_card_thread",
    description: "Read a task card's description, checklist items, and recent comments (verified to belong to this client).",
    access: "read",
    schema: z.strictObject({ taskId: z.string().regex(UUID) }),
    async execute(ctx, { taskId }) {
      const [row] = await ctx.db
        .select({ task: tasks, bookTitle: projects.bookTitle })
        .from(tasks)
        .innerJoin(projects, eq(tasks.projectId, projects.id))
        .where(and(eq(tasks.id, taskId), eq(projects.clientId, clientId)));
      if (!row) return { ok: false, error: "Task card not found for this client" };
      const [checkItems, commentRows] = await Promise.all([
        ctx.db.select().from(taskChecklists).where(eq(taskChecklists.taskId, taskId)).orderBy(asc(taskChecklists.position)),
        ctx.db
          .select({ comment: comments, authorName: staffUsers.name })
          .from(comments)
          .leftJoin(staffUsers, eq(comments.authorId, staffUsers.id))
          .where(eq(comments.taskId, taskId))
          .orderBy(desc(comments.createdAt))
          .limit(20),
      ]);
      return {
        ok: true,
        output: {
          taskId: row.task.id,
          projectId: row.task.projectId,
          bookTitle: row.bookTitle,
          title: masked(row.task.title),
          stage: row.task.stage,
          dueDate: row.task.dueDate,
          description: row.task.description ? fence("Card description:", masked(row.task.description)) : null,
          checklists: checkItems.map((c) => ({ title: masked(c.title), completed: Boolean(c.completedAt) })),
          comments: commentRows.map(({ comment: c, authorName }) => ({
            commentId: c.id,
            authorName: authorName ?? "System",
            body: fence("Comment:", masked(plainText(c.body))),
            createdAt: c.createdAt.toISOString(),
          })),
        },
      };
    },
  });

  const getHandoffAndBriefs = defineTool({
    name: "get_handoff_and_briefs",
    description:
      "Read sales handoff (written/spoken promises, promised deliverables, revision terms, goal date, clearance timestamp, expectations), held responses, briefs, unread answers, and book details.",
    access: "read",
    schema: z.strictObject({
      projectId: z.string().regex(UUID).optional(),
      briefType: z.enum(BRIEF_TYPES).optional(),
    }),
    async execute(ctx, args) {
      const scoped = await scopedProjectRows(ctx.db, args.projectId);
      if (scoped.length === 0) return { ok: true, output: { books: [] } };
      const pIds = scoped.map((p) => p.id);
      const [handoffRows, heldRows, briefRows, formRows, detailRows] = await Promise.all([
        ctx.db.select().from(handoffs).where(inArray(handoffs.projectId, pIds)),
        ctx.db.select().from(handoffResponses).where(inArray(handoffResponses.projectId, pIds)).orderBy(desc(handoffResponses.createdAt)).limit(20),
        ctx.db
          .select()
          .from(briefs)
          .where(
            args.briefType
              ? and(inArray(briefs.projectId, pIds), eq(briefs.type, args.briefType))
              : inArray(briefs.projectId, pIds),
          ),
        ctx.db.select().from(formResponses).where(inArray(formResponses.projectId, pIds)).orderBy(desc(formResponses.submittedAt)).limit(20),
        ctx.db.select().from(bookDetails).where(inArray(bookDetails.projectId, pIds)),
      ]);
      return {
        ok: true,
        output: {
          books: scoped.map((p) => {
            const h = handoffRows.find((r) => r.projectId === p.id);
            const details = detailRows.find((r) => r.projectId === p.id);
            return {
              projectId: p.id,
              bookTitle: p.bookTitle,
              handoff: h
                ? {
                    status: h.status,
                    promises: (h.promises ?? []).map(masked),
                    spokenPromises: (h.spokenPromises ?? []).map(masked),
                    promisesReviewedAt: h.promisesReviewedAt?.toISOString() ?? null,
                    clientExpectations: h.clientExpectations ? fence("Expectations:", masked(h.clientExpectations)) : null,
                    deliverablesPromised: (h.deliverablesPromised ?? []).map(masked),
                    revisionTerms: h.revisionTerms,
                    goalDate: h.targetDate,
                    dateFlexibility: h.dateFlexibility,
                    openItems: (h.openItems ?? []).map(masked),
                  }
                : null,
              heldHandoffResponses: heldRows.filter((r) => r.projectId === p.id && r.held).map((r) => ({ id: r.id, held: r.held })),
              briefs: briefRows
                .filter((b) => b.projectId === p.id)
                .map((b) => ({ type: b.type, status: b.status, submittedOn: b.submittedOn, answers: b.answers })),
              unreadFormAnswers: formRows
                .filter((r) => r.projectId === p.id && (r.unread?.length ?? 0) > 0)
                .map((r) => ({ briefType: r.form, unread: r.unread })),
              bookDetails: details ?? null,
            };
          }),
        },
      };
    },
  });

  const getConcernsAndHealth = defineTool({
    name: "get_concerns_and_health",
    description: "Read relationship health events, open/resolved concerns, and AI project briefings across this client's books.",
    access: "read",
    schema: z.strictObject({ projectId: z.string().regex(UUID).optional() }),
    async execute(ctx, args) {
      const scoped = await scopedProjectRows(ctx.db, args.projectId);
      if (scoped.length === 0) return { ok: true, output: { healthEvents: [], concerns: [], briefings: [] } };
      const pIds = scoped.map((p) => p.id);
      const [hRows, cRows, bRows] = await Promise.all([
        ctx.db.select().from(healthEvents).where(inArray(healthEvents.projectId, pIds)).orderBy(desc(healthEvents.sequence)).limit(20),
        ctx.db
          .select({ concern: concerns, ownerName: staffUsers.name })
          .from(concerns)
          .leftJoin(staffUsers, eq(concerns.ownerId, staffUsers.id))
          .where(inArray(concerns.projectId, pIds))
          .orderBy(desc(concerns.createdAt))
          .limit(30),
        ctx.db.select().from(projectBriefings).where(inArray(projectBriefings.projectId, pIds)),
      ]);
      return {
        ok: true,
        output: {
          healthEvents: hRows.map((h) => ({
            projectId: h.projectId,
            rating: h.rating,
            checkpoint: h.checkpoint,
            reason: masked(h.reason),
            createdAt: h.createdAt.toISOString(),
          })),
          concerns: cRows.map(({ concern: c, ownerName }) => ({
            concernId: c.id,
            projectId: c.projectId,
            severity: c.severity,
            status: c.status,
            source: c.source,
            summary: masked(c.summary),
            ownerName: ownerName ?? null,
            createdAt: c.createdAt.toISOString(),
          })),
          briefings: bRows.map((b) => ({
            projectId: b.projectId,
            priority: b.priority,
            summary: masked(b.summary),
            risks: (b.risks ?? []).map((r) => ({ kind: r.kind, title: masked(r.title), detail: masked(r.detail) })),
            nextSteps: (b.nextSteps ?? []).map((n) => ({ title: masked(n.title), detail: masked(n.detail), who: n.who, urgency: n.urgency })),
          })),
        },
      };
    },
  });

  const getAiAutopilotActivity = defineTool({
    name: "get_ai_autopilot_activity",
    description:
      "Read AI governance activity for this client: hands-off books, pending/recent agent proposals, AI actions, call follow-ups, scheduled calls, and harness runs.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const scoped = await scopedProjectRows(ctx.db);
      const pIds = scoped.map((p) => p.id);
      const [handsOff, proposals, actions, followUps, scheduled, runs] = await Promise.all([
        pIds.length > 0 ? ctx.db.select().from(aiHandsOff).where(inArray(aiHandsOff.projectId, pIds)) : Promise.resolve([]),
        pIds.length > 0 ? ctx.db.select().from(agentProposals).where(inArray(agentProposals.projectId, pIds)).orderBy(desc(agentProposals.createdAt)).limit(25) : Promise.resolve([]),
        pIds.length > 0 ? ctx.db.select().from(aiActions).where(inArray(aiActions.projectId, pIds)).orderBy(desc(aiActions.createdAt)).limit(25) : Promise.resolve([]),
        pIds.length > 0 ? ctx.db.select().from(callFollowUps).where(inArray(callFollowUps.projectId, pIds)).orderBy(desc(callFollowUps.createdAt)).limit(15) : Promise.resolve([]),
        pIds.length > 0 ? ctx.db.select().from(scheduledCalls).where(inArray(scheduledCalls.projectId, pIds)).orderBy(desc(scheduledCalls.createdAt)).limit(15) : Promise.resolve([]),
        ctx.db.select().from(aiHarnessRuns).where(eq(aiHarnessRuns.clientId, clientId)).orderBy(desc(aiHarnessRuns.startedAt)).limit(15),
      ]);
      return {
        ok: true,
        output: {
          handsOffProjectIds: handsOff.map((h) => h.projectId),
          proposals: proposals.map((p) => ({
            proposalId: p.id,
            projectId: p.projectId,
            kind: p.payload.kind,
            status: p.status,
            aiNote: p.aiNote ? masked(p.aiNote) : null,
            createdAt: p.createdAt.toISOString(),
          })),
          actions: actions.map((a) => ({
            id: a.id,
            projectId: a.projectId,
            kind: a.kind,
            decision: a.decision,
            reason: a.reason ? masked(a.reason) : null,
            createdAt: a.createdAt.toISOString(),
          })),
          callFollowUps: followUps.map((f) => ({ id: f.id, kind: f.kind, state: f.state })),
          scheduledCalls: scheduled.map((s) => ({ id: s.id, flow: s.flow, state: s.state, reason: s.reason })),
          harnessRuns: runs.map((r) => ({ id: r.id, agent: r.agent, status: r.status, stepsUsed: r.stepsUsed, startedAt: r.startedAt.toISOString() })),
        },
      };
    },
  });

  const getLeadHistory = defineTool({
    name: "get_lead_history",
    description: "Read client attribution (source/UTM), lead notes, and lead stage events.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const [[client], notes, events] = await Promise.all([
        ctx.db.select().from(clients).where(eq(clients.id, clientId)),
        ctx.db
          .select({ note: leadNotes, authorName: staffUsers.name })
          .from(leadNotes)
          .leftJoin(staffUsers, eq(leadNotes.authorId, staffUsers.id))
          .where(eq(leadNotes.clientId, clientId))
          .orderBy(desc(leadNotes.createdAt))
          .limit(25),
        ctx.db
          .select({ event: leadEvents, actorName: staffUsers.name })
          .from(leadEvents)
          .leftJoin(staffUsers, eq(leadEvents.actorId, staffUsers.id))
          .where(eq(leadEvents.clientId, clientId))
          .orderBy(desc(leadEvents.createdAt))
          .limit(25),
      ]);
      return {
        ok: true,
        output: {
          attribution: client
            ? {
                sourceId: client.sourceId,
                utmSource: client.utmSource,
                utmMedium: client.utmMedium,
                campaign: client.campaign,
                nextFollowUpAt: client.nextFollowUpAt?.toISOString() ?? null,
              }
            : null,
          leadNotes: notes.map(({ note: n, authorName }) => ({
            noteId: n.id,
            channel: n.channel,
            authorName: authorName ?? null,
            body: fence("Lead note:", masked(n.body)),
            createdAt: n.createdAt.toISOString(),
          })),
          leadEvents: events.map(({ event: e, actorName }) => ({
            id: e.id,
            kind: e.kind,
            summary: masked(e.summary),
            actorName: actorName ?? null,
            createdAt: e.createdAt.toISOString(),
          })),
        },
      };
    },
  });

  const listClientFiles = defineTool({
    name: "list_client_files",
    description: "List files on record for this client (attachments, forms, covers, manuscripts) with fileId and inspection summaries.",
    access: "read",
    schema: z.strictObject({ projectId: z.string().regex(UUID).optional() }),
    async execute(ctx, args) {
      const targetProj = args.projectId ?? projectId;
      const rows = await ctx.db
        .select()
        .from(clientFiles)
        .where(
          targetProj
            ? and(eq(clientFiles.clientId, clientId), eq(clientFiles.projectId, targetProj))
            : eq(clientFiles.clientId, clientId),
        )
        .orderBy(desc(clientFiles.receivedAt))
        .limit(60);
      return {
        ok: true,
        output: {
          files: rows.map((f) => ({
            fileId: f.id,
            projectId: f.projectId,
            name: masked(f.name),
            source: f.source,
            contentType: f.contentType,
            inspectedAt: f.inspectedAt?.toISOString() ?? null,
            summary: f.summary,
            receivedAt: f.receivedAt.toISOString(),
          })),
        },
      };
    },
  });

  const askFileTool = defineTool({
    name: "ask_file",
    description: "Ask a factual question about an uploaded client file (PDF, manuscript, or cover image).",
    access: "read",
    schema: z.strictObject({
      fileId: z.string().regex(UUID),
      question: z.string().min(1).max(400).optional(),
    }),
    async execute(ctx, { fileId, question }) {
      const [file] = await ctx.db
        .select()
        .from(clientFiles)
        .where(and(eq(clientFiles.id, fileId), eq(clientFiles.clientId, clientId)));
      if (!file) return { ok: false, error: "File not found for this client" };
      if (!services) return { ok: false, error: "Live file inspection service is unavailable in this context" };
      const res = await askFile(
        { db: ctx.db, services, projectId: file.projectId ?? projectId ?? "", now: ctx.now },
        file,
        question ?? "Summarize this file.",
      );
      return {
        ok: true,
        output: {
          fileId: file.id,
          found: res.found,
          where: res.where,
          answer: fence("File inspection:", masked(res.answer)),
        },
      };
    },
  });

  const compareFilesTool = defineTool({
    name: "compare_files",
    description: "Compare two client files (e.g. two cover drafts or manuscripts) to verify what changed.",
    access: "read",
    schema: z.strictObject({
      firstFileId: z.string().regex(UUID),
      secondFileId: z.string().regex(UUID),
      focus: z.string().max(240).optional(),
    }),
    async execute(ctx, { firstFileId, secondFileId, focus }) {
      const found = await ctx.db
        .select()
        .from(clientFiles)
        .where(and(eq(clientFiles.clientId, clientId), inArray(clientFiles.id, [firstFileId, secondFileId])));
      const first = found.find((f) => f.id === firstFileId);
      const second = found.find((f) => f.id === secondFileId);
      if (!first || !second) return { ok: false, error: "Both files must belong to this client" };
      if (!services) return { ok: false, error: "Live file comparison service is unavailable in this context" };
      const compared = await compareFiles(
        { db: ctx.db, services, projectId: first.projectId ?? projectId ?? "", now: ctx.now },
        first,
        second,
        focus,
      );
      return {
        ok: true,
        output: {
          summary: fence("File comparison:", masked(compared.summary)),
          differences: compared.differences,
          same: compared.same,
        },
      };
    },
  });

  const searchKnowledge = defineTool({
    name: "search_knowledge",
    description: "Search company-approved publishing SOPs and policies.",
    access: "read",
    schema: z.strictObject({ query: z.string().min(1).max(160) }),
    async execute(ctx, { query }) {
      const terms = query.toLowerCase().split(/\s+/).filter((w) => w.length >= 3).slice(0, 6);
      const rows = await ctx.db
        .select()
        .from(knowledgeEntries)
        .where(eq(knowledgeEntries.state, "approved"))
        .orderBy(desc(knowledgeEntries.updatedAt))
        .limit(80);
      const matched = rows
        .map((r) => {
          const hay = `${r.topic} ${r.question} ${r.answer}`.toLowerCase();
          const score = terms.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
          return { r, score };
        })
        .filter((x) => terms.length === 0 || x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
      return {
        ok: true,
        output: {
          entries: matched.map(({ r }) => ({
            id: r.id,
            topic: r.topic,
            question: r.question,
            answer: r.answer,
          })),
        },
      };
    },
  });

  const getClientFinancials = defineTool({
    name: "get_client_financials",
    description:
      "Read full financial ledger for this client: deals, project plans, payments, payment splits, overdue installment arrears, refunds/chargebacks, and rollups.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      if (!canReadFinancials) {
        return { ok: false, error: "You do not have permission to read client financials" };
      }
      const dossier = await getClientAuditDossier(ctx.db, actor, clientId);
      if (!dossier.financials) {
        return { ok: false, error: "Financial records unavailable" };
      }
      return { ok: true, output: dossier.financials };
    },
  });

  const citeSources = defineTool({
    name: "cite_sources",
    description:
      "Attach verified clickable evidence citations to your final answer. Always cite exact IDs returned by tools.",
    access: "read",
    schema: z.strictObject({
      citations: z.array(auditCitationRef).min(1).max(25),
    }),
    async execute(ctx, { citations }) {
      const verified = await verifyAuditCitations(
        ctx.db,
        { clientId, projectId, canReadFinancials },
        citations,
      );
      if (verified.length > 0) {
        await onCitations(verified);
      }
      return {
        ok: true,
        output: {
          verifiedCount: verified.length,
          rejectedCount: citations.length - verified.length,
          labels: verified.map((c) => c.label),
        },
      };
    },
  });

  const baseTools = [
    getClientAuditSignals,
    getClientMemoryLedger,
    listClientProjects,
    listClientEmails,
    readEmail,
    listClientCalls,
    getCallTranscript,
    listClientTasks,
    getCardThread,
    getHandoffAndBriefs,
    getConcernsAndHealth,
    getAiAutopilotActivity,
    getLeadHistory,
    listClientFiles,
    askFileTool,
    compareFilesTool,
    searchKnowledge,
    loadPlaybookTool(),
    citeSources,
  ];

  return canReadFinancials ? [...baseTools, getClientFinancials] : baseTools;
}
