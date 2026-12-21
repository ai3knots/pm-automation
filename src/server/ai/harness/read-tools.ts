// Scoped on-demand read tools for the CRM AI harness. Every query is strictly fenced by projectId.
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";

import {
  agentSessions,
  bookDetails,
  briefs,
  clientFiles,
  clientMemories,
  comments,
  concerns,
  discoveryNotes,
  emails,
  formResponses,
  formSecrets,
  handoffResponses,
  handoffs,
  healthEvents,
  knowledgeEntries,
  projectBriefings,
  projects,
  staffUsers,
  taskChecklists,
  tasks,
} from "../../../db/schema";
import { FLOW_CALLS } from "../../../lib/agent";
import { AUTOPILOT_LIMITS } from "../../../lib/ai-autopilot";
import { fence } from "../../../lib/ai-fence";
import { plainText } from "../../../lib/comment-doc";
import { dateIn } from "../../../lib/dates";
import { BRIEF_TYPES } from "../../../lib/intake";
import { redactText } from "../../../lib/screen";
import type { AgentServices } from "../../agent/services";
import { askFile, compareFiles } from "../../files/inspect";
import { UPLOADED } from "../../forms";
import { businessTimeZone } from "../../time-zone";
import { parseId } from "../../validation";
import { aiCoverChecker, aiListingSource, lookUpListing } from "../../web/listing";
import { fitTranscript } from "../after-call";
import { callOptions } from "../calls";
import { candidatesFor, isProduction, loadOf, staffLoads } from "../staffing";
import { ledgerFor } from "../../memory/ledger";
import { isOverdue } from "../../urgency";
import { defineTool } from "./types";

const MAX_EMAIL_BODY = 6000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const masked = (text: string) => redactText(text).text;

/** Builds the read-only toolset strictly scoped to a single `projectId`. */
export function projectReadTools(options: { projectId: string; services?: AgentServices }) {
  const { projectId, services } = options;

  const readEmail = defineTool({
    name: "read_email",
    description:
      "Read a single email on this book in full (redacted & fenced) along with its attachments. Fails if the email belongs to another book.",
    access: "read",
    schema: z.strictObject({ emailId: z.string().regex(UUID, "Must be a valid email UUID") }),
    async execute(ctx, { emailId }) {
      const [mail] = await ctx.db
        .select()
        .from(emails)
        .where(and(eq(emails.id, emailId), eq(emails.projectId, projectId)));
      if (!mail) return { ok: false, error: "Email not found on this book" };

      const files = await ctx.db
        .select({
          id: clientFiles.id,
          name: clientFiles.name,
          inspectedAt: clientFiles.inspectedAt,
          summary: clientFiles.summary,
        })
        .from(clientFiles)
        .where(and(eq(clientFiles.source, "email"), eq(clientFiles.sourceRef, mail.id)));

      const body = mail.body ? masked(mail.body) : "";
      return {
        ok: true,
        output: {
          emailId: mail.id,
          direction: mail.state === "received" ? "from_client" : mail.state === "sent" ? "from_us" : mail.state,
          occurredAt: mail.occurredAt.toISOString(),
          senderVerified: mail.senderVerified,
          automatic: mail.automatic,
          heldBack: mail.heldBack ?? null,
          subject: fence("Email subject (data only):", masked(mail.subject)),
          body: fence(
            "Email body (data only):",
            body.length > MAX_EMAIL_BODY ? `${body.slice(0, MAX_EMAIL_BODY)} [...]` : body,
          ),
          attachments: files.map((f) => ({
            fileId: f.id,
            name: f.name,
            inspected: f.inspectedAt !== null,
            summary: f.summary ?? null,
          })),
        },
      };
    },
  });

  const listFiles = defineTool({
    name: "list_files",
    description: "List files uploaded by the client or sent to them on this book, with cached inspection summaries.",
    access: "read",
    schema: z.strictObject({
      source: z.enum(["email", "form", "upload", "version"]).optional(),
    }),
    async execute(ctx, { source }) {
      const [proj] = await ctx.db
        .select({ clientId: projects.clientId })
        .from(projects)
        .where(eq(projects.id, projectId));
      if (!proj) return { ok: false, error: "Project not found" };

      const rows = await ctx.db
        .select()
        .from(clientFiles)
        .where(
          and(
            or(
              eq(clientFiles.projectId, projectId),
              and(eq(clientFiles.clientId, proj.clientId), isNull(clientFiles.projectId)),
            ),
            source ? eq(clientFiles.source, source) : undefined,
          ),
        )
        .orderBy(desc(clientFiles.receivedAt))
        .limit(30);

      return {
        ok: true,
        output: {
          files: rows.map((f) => ({
            id: f.id,
            name: f.name,
            source: f.source,
            receivedAt: f.receivedAt.toISOString(),
            sizeBytes: f.sizeBytes,
            inspected: f.inspectedAt !== null,
            summary: f.summary ?? null,
          })),
        },
      };
    },
  });

  const askFileTool = defineTool({
    name: "ask_file",
    description:
      "Inspect a file on this book or answer a specific question about its contents. Uses cached summary if no question is passed.",
    access: "read",
    schema: z.strictObject({
      fileId: z.string().regex(UUID, "Must be a valid file UUID"),
      question: z.string().min(1).max(300).optional(),
    }),
    async execute(ctx, { fileId, question }) {
      const [proj] = await ctx.db
        .select({ clientId: projects.clientId })
        .from(projects)
        .where(eq(projects.id, projectId));
      if (!proj) return { ok: false, error: "Project not found" };

      const [file] = await ctx.db
        .select()
        .from(clientFiles)
        .where(
          and(
            eq(clientFiles.id, parseId(fileId)),
            or(
              eq(clientFiles.projectId, projectId),
              and(eq(clientFiles.clientId, proj.clientId), isNull(clientFiles.projectId)),
            ),
          ),
        );
      if (!file) return { ok: false, error: "File not found on this book" };

      if (!question && file.inspectedAt && file.summary) {
        return { ok: true, output: { fileId: file.id, name: file.name, summary: file.summary } };
      }
      if (question && services) {
        const answer = await askFile({ db: ctx.db, services, projectId, now: ctx.now }, file, question);
        return { ok: true, output: { fileId: file.id, name: file.name, answer } };
      }
      return {
        ok: true,
        output: {
          fileId: file.id,
          name: file.name,
          inspected: file.inspectedAt !== null,
          summary: file.summary ?? null,
          note: file.inspectedAt ? undefined : "File has not been inspected yet.",
        },
      };
    },
  });

  const getCardThread = defineTool({
    name: "get_card_thread",
    description:
      "Read a task card on this book and its full chronological comment thread (parent comments and replies, un-truncated).",
    access: "read",
    schema: z.strictObject({ cardId: z.string().regex(UUID, "Must be a valid card UUID") }),
    async execute(ctx, { cardId }) {
      const [card] = await ctx.db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, cardId), eq(tasks.projectId, projectId), isNull(tasks.archivedAt)));
      if (!card) return { ok: false, error: "Card not found on this book" };

      const commentRows = await ctx.db
        .select({ comment: comments, authorName: staffUsers.name })
        .from(comments)
        .leftJoin(staffUsers, eq(comments.authorId, staffUsers.id))
        .where(and(eq(comments.taskId, card.id), isNull(comments.deletedAt)))
        .orderBy(asc(comments.createdAt), asc(comments.id));

      const checklistRows = await ctx.db
        .select({
          id: taskChecklists.id,
          title: taskChecklists.title,
          completedAt: taskChecklists.completedAt,
        })
        .from(taskChecklists)
        .where(eq(taskChecklists.taskId, card.id))
        .orderBy(asc(taskChecklists.position), asc(taskChecklists.createdAt));

      return {
        ok: true,
        output: {
          card: {
            id: card.id,
            title: card.title,
            description: card.description ? masked(card.description) : null,
            stage: card.stage,
            clientType: card.clientType,
            priority: card.priority,
            dueDate: card.dueDate,
            startDate: card.startDate,
            ownerId: card.assigneeId,
            clientNextStep: card.clientNextStep,
          },
          checklists: checklistRows.map((item) => ({
            id: item.id,
            title: masked(item.title),
            completed: item.completedAt !== null,
          })),
          comments: commentRows.map(({ comment, authorName }) => ({
            id: comment.id,
            parentId: comment.parentId,
            author: comment.authorType === "ai" ? "AI" : authorName ?? "Staff",
            authorType: comment.authorType,
            text: masked(plainText(comment.body)),
            createdAt: comment.createdAt.toISOString(),
            sources: comment.sources ?? [],
          })),
        },
      };
    },
  });

  const getBriefAnswers = defineTool({
    name: "get_brief_answers",
    description:
      "Read the project's brief status and latest submitted form answers for a given briefType (private/login secrets excluded).",
    access: "read",
    schema: z.strictObject({ briefType: z.enum(BRIEF_TYPES) }),
    async execute(ctx, { briefType }) {
      const [brief] = await ctx.db
        .select()
        .from(briefs)
        .where(and(eq(briefs.projectId, projectId), eq(briefs.type, briefType)));
      const [response] = await ctx.db
        .select({ response: formResponses, locked: formSecrets.questions })
        .from(formResponses)
        .leftJoin(formSecrets, eq(formSecrets.formResponseId, formResponses.id))
        .where(and(eq(formResponses.projectId, projectId), eq(formResponses.form, briefType)))
        .orderBy(desc(formResponses.submittedAt))
        .limit(1);

      const zone = businessTimeZone();
      return {
        ok: true,
        output: {
          briefType,
          status: brief?.status ?? "not_tracked",
          answers: brief?.answers ?? null,
          latestSubmission: response
            ? {
                submittedOn: dateIn(zone, response.response.submittedAt),
                hasSealedSecrets: Boolean(response.locked?.length),
                questions: response.response.answers
                  .filter((a) => !/^email address$/i.test(a.question.trim()))
                  .map((a) => ({
                    question: a.question,
                    answer: a.values
                      .map((v) =>
                        UPLOADED.test(v)
                          ? v
                          : v.startsWith("[Kept privately")
                            ? "(kept privately)"
                            : masked(v),
                      )
                      .join("; "),
                  })),
              }
            : null,
        },
      };
    },
  });

  const getBookDetails = defineTool({
    name: "get_book_details",
    description: "Read the book's structured publishing metadata (ISBNs, ASIN, trim size, formats, imprint).",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const [details] = await ctx.db
        .select()
        .from(bookDetails)
        .where(eq(bookDetails.projectId, projectId));
      if (!details) return { ok: true, output: { found: false } };
      return { ok: true, output: { found: true, details } };
    },
  });

  const searchKnowledge = defineTool({
    name: "search_knowledge",
    description: "Search admin-approved company process & FAQ knowledge entries by keyword.",
    access: "read",
    schema: z.strictObject({
      query: z.string().min(1).max(200),
      audience: z.enum(["client_safe", "staff"]).optional(),
    }),
    async execute(ctx, { query, audience }) {
      const rows = await ctx.db
        .select()
        .from(knowledgeEntries)
        .where(
          and(
            eq(knowledgeEntries.state, "approved"),
            audience ? eq(knowledgeEntries.audience, audience) : undefined,
          ),
        );
      const terms = query
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length > 2);
      const scored = rows
        .map((r) => {
          const hay = `${r.topic} ${r.question} ${r.answer}`.toLowerCase();
          const score = terms.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
          return { row: r, score };
        })
        .filter((x) => x.score > 0 || terms.length === 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);

      return {
        ok: true,
        output: {
          matches: scored.map(({ row }) => ({
            topic: row.topic,
            audience: row.audience,
            question: row.question,
            answer: row.answer,
          })),
        },
      };
    },
  });

  const compareFilesTool = defineTool({
    name: "compare_files",
    description: "Compare two files on this book (e.g. two manuscript chapters or two cover designs).",
    access: "read",
    schema: z.strictObject({
      firstFileId: z.string().regex(UUID, "Must be a valid file UUID"),
      secondFileId: z.string().regex(UUID, "Must be a valid file UUID"),
      focus: z.string().min(1).max(200).optional(),
    }),
    async execute(ctx, { firstFileId, secondFileId, focus }) {
      const [proj] = await ctx.db
        .select({ clientId: projects.clientId })
        .from(projects)
        .where(eq(projects.id, projectId));
      if (!proj) return { ok: false, error: "Project not found" };

      const loadFile = async (id: string) => {
        const [f] = await ctx.db
          .select()
          .from(clientFiles)
          .where(
            and(
              eq(clientFiles.id, parseId(id)),
              or(
                eq(clientFiles.projectId, projectId),
                and(eq(clientFiles.clientId, proj.clientId), isNull(clientFiles.projectId)),
              ),
            ),
          );
        return f ?? null;
      };

      const [first, second] = await Promise.all([loadFile(firstFileId), loadFile(secondFileId)]);
      if (!first || !second) return { ok: false, error: "One or both files were not found on this book" };

      if (services) {
        const compared = await compareFiles(
          { db: ctx.db, services, projectId, now: ctx.now },
          first,
          second,
          focus,
        );
        return { ok: true, output: { first: first.name, second: second.name, ...compared } };
      }

      return {
        ok: true,
        output: {
          first: { id: first.id, name: first.name, summary: first.summary ?? null },
          second: { id: second.id, name: second.name, summary: second.summary ?? null },
          note: "Live file comparison is not configured; returning cached summaries.",
        },
      };
    },
  });

  const lookUpListingTool = defineTool({
    name: "look_up_listing",
    description: "Look up the book's public store listing (Amazon / Google Books) and compare against CRM metadata.",
    access: "read",
    schema: z.strictObject({
      asin: z.string().trim().regex(/^[A-Z0-9]{10}$/i, "Must be a 10-character ASIN").optional(),
      isbn: z.string().trim().regex(/^[0-9Xx -]{10,17}$/, "Must be a valid ISBN").optional(),
    }),
    async execute(ctx, { asin, isbn }) {
      if (!services) {
        return { ok: false, error: "Live listing lookup is not configured in this run" };
      }
      const res = await lookUpListing(
        {
          db: ctx.db,
          projectId,
          now: ctx.now,
          source: aiListingSource(services),
          raiseCard: async () => {},
          checkCover: aiCoverChecker({ db: ctx.db, services, projectId, now: ctx.now }),
        },
        { asin: asin?.toUpperCase(), isbn },
      );
      return { ok: true, output: res };
    },
  });

  const getCandidates = defineTool({
    name: "get_candidates",
    description:
      "Get eligible production staff candidates and current workload for a specific todo card or all unassigned/overloaded todo client-work cards on this book.",
    access: "read",
    schema: z.strictObject({
      cardId: z.string().regex(UUID, "Must be a valid card UUID").optional(),
    }),
    async execute(ctx, { cardId }) {
      const today = dateIn(businessTimeZone(), ctx.now);
      const loads = await staffLoads(ctx.db, today);

      if (cardId) {
        const [card] = await ctx.db
          .select()
          .from(tasks)
          .where(and(eq(tasks.id, cardId), eq(tasks.projectId, projectId)));
        if (!card) return { ok: false, error: "Card not found on this book" };
        const candidates = await candidatesFor(ctx.db, card, loads);
        return {
          ok: true,
          output: {
            card: {
              id: card.id,
              title: card.title,
              stage: card.stage,
              clientType: card.clientType,
              estimatedHours: Number(card.estimatedHours),
              currentOwnerId: card.assigneeId,
            },
            candidates,
          },
        };
      }

      const waiting = await ctx.db
        .select({ card: tasks, role: staffUsers.role, ownerName: staffUsers.name })
        .from(tasks)
        .innerJoin(staffUsers, eq(tasks.assigneeId, staffUsers.id))
        .where(and(eq(tasks.projectId, projectId), inArray(tasks.stage, ["onboarded", "todo"])));

      const targets = [];
      for (const { card, role, ownerName } of waiting) {
        if (!card.clientType) continue;
        const overloaded = loadOf(loads, card.assigneeId).openHours >= AUTOPILOT_LIMITS.workloadCeilingHours;
        if (isProduction(role) && !overloaded) continue;
        const candidates = await candidatesFor(ctx.db, card, loads);
        if (candidates.length > 0) {
          targets.push({
            cardId: card.id,
            title: card.title,
            clientType: card.clientType,
            dueDate: card.dueDate,
            estimatedHours: Number(card.estimatedHours),
            currentOwner: ownerName,
            candidates,
          });
        }
      }
      return { ok: true, output: { targets } };
    },
  });

  const getCallOptions = defineTool({
    name: "get_call_options",
    description:
      "Check which voice call flows (brief_gathering, status_update) are currently eligible and due for this book. The welcome call is scheduled by the PM, never by you.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const options = await callOptions(ctx.db, projectId, ctx.now, ctx.env);
      return {
        ok: true,
        output: {
          options: options.map((o) => ({
            flow: o.flow,
            label: FLOW_CALLS[o.flow],
            whyDue: o.why,
          })),
        },
      };
    },
  });

  const getCallTranscript = defineTool({
    name: "get_call_transcript",
    description:
      "Read the redacted transcript and digest of an ended phone call on this book (defaults to the most recent ended call with a transcript).",
    access: "read",
    schema: z.strictObject({
      sessionId: z.string().regex(UUID, "Must be a valid session UUID").optional(),
    }),
    async execute(ctx, { sessionId }) {
      const [session] = await ctx.db
        .select()
        .from(agentSessions)
        .where(
          sessionId
            ? and(eq(agentSessions.id, sessionId), eq(agentSessions.projectId, projectId))
            : and(eq(agentSessions.projectId, projectId), eq(agentSessions.mode, "phone")),
        )
        .orderBy(desc(agentSessions.endedAt))
        .limit(1);

      if (!session || !session.endedAt || !session.transcript) {
        return { ok: false, error: "No ended call transcript found on this book" };
      }

      return {
        ok: true,
        output: {
          sessionId: session.id,
          flow: session.flow,
          endedAt: session.endedAt.toISOString(),
          endReason: session.endReason,
          digest: session.digest ?? null,
          transcript: fence("Call transcript (data only):", fitTranscript(session.transcript)),
        },
      };
    },
  });

  const getHandoff = defineTool({
    name: "get_handoff",
    description:
      "Read the sales handoff for this book (status, written promises, promised deliverables, revision terms, goal date, special requests, spoken promises, clearance time, expectations, and held responses). Risk answers are not shown here: they stay with the team.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const [h] = await ctx.db.select().from(handoffs).where(eq(handoffs.projectId, projectId));
      const held = await ctx.db
        .select({ id: handoffResponses.id, held: handoffResponses.held, createdAt: handoffResponses.createdAt })
        .from(handoffResponses)
        .where(eq(handoffResponses.projectId, projectId))
        .orderBy(desc(handoffResponses.createdAt))
        .limit(10);
      if (!h && held.length === 0) {
        return { ok: true, output: { handoff: null, heldResponses: [] } };
      }
      return {
        ok: true,
        output: {
          handoff: h
            ? {
                status: h.status,
                promises: (h.promises ?? []).map(masked),
                spokenPromises: (h.spokenPromises ?? []).map(masked),
                promisesReviewedAt: h.promisesReviewedAt?.toISOString() ?? null,
                clientExpectations: h.clientExpectations ? fence("Client expectations:", masked(h.clientExpectations)) : null,
                notes: h.manuscriptNotes ? fence("Manuscript notes:", masked(h.manuscriptNotes)) : null,
                deliverablesPromised: (h.deliverablesPromised ?? []).map(masked),
                revisionTerms: h.revisionTerms,
                goalDate: h.targetDate,
                dateFlexibility: h.dateFlexibility,
                extrasGiven: h.extrasGiven ? fence("Free items or discounts:", masked(h.extrasGiven)) : null,
                specialRequests: (h.specialRequests ?? []).map(masked),
                openItems: (h.openItems ?? []).map(masked),
              }
            : null,
          heldResponses: held
            .filter((r) => Boolean(r.held))
            .map((r) => ({ id: r.id, held: r.held, createdAt: r.createdAt.toISOString() })),
        },
      };
    },
  });

  const listProjectCards = defineTool({
    name: "list_project_cards",
    description: "List task cards on this book with stage, dueDate, overdue status, owner, and clientType.",
    access: "read",
    schema: z.strictObject({
      includeClosed: z.boolean().default(false),
    }),
    async execute(ctx, { includeClosed }) {
      const rows = await ctx.db
        .select({
          id: tasks.id,
          title: tasks.title,
          stage: tasks.stage,
          clientType: tasks.clientType,
          dueDate: tasks.dueDate,
          waitingSince: tasks.waitingSince,
          ownerName: staffUsers.name,
          agentOrigin: tasks.agentOrigin,
        })
        .from(tasks)
        .leftJoin(staffUsers, eq(tasks.assigneeId, staffUsers.id))
        .where(eq(tasks.projectId, projectId))
        .orderBy(asc(tasks.dueDate), desc(tasks.createdAt))
        .limit(100);
      const today = dateIn(businessTimeZone(), ctx.now);
      const filtered = includeClosed
        ? rows
        : rows.filter((r) => !["approved", "completed", "cancelled"].includes(r.stage));
      return {
        ok: true,
        output: {
          cards: filtered.map((r) => ({
            taskId: r.id,
            title: masked(r.title),
            stage: r.stage,
            clientType: r.clientType,
            dueDate: r.dueDate,
            waitingSince: r.waitingSince,
            overdue: isOverdue({ dueDate: r.dueDate, status: r.stage }, today),
            ownerName: r.ownerName ?? null,
            agentOrigin: r.agentOrigin,
          })),
        },
      };
    },
  });

  const getProjectHealthAndConcerns = defineTool({
    name: "get_project_health_and_concerns",
    description: "Read relationship health events, open/resolved concerns, and latest AI briefing for this book.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const [healthRows, concernRows, [briefing]] = await Promise.all([
        ctx.db.select().from(healthEvents).where(eq(healthEvents.projectId, projectId)).orderBy(desc(healthEvents.sequence)).limit(10),
        ctx.db
          .select({ concern: concerns, ownerName: staffUsers.name })
          .from(concerns)
          .leftJoin(staffUsers, eq(concerns.ownerId, staffUsers.id))
          .where(eq(concerns.projectId, projectId))
          .orderBy(desc(concerns.createdAt))
          .limit(20),
        ctx.db.select().from(projectBriefings).where(eq(projectBriefings.projectId, projectId)),
      ]);
      return {
        ok: true,
        output: {
          healthEvents: healthRows.map((h) => ({
            rating: h.rating,
            checkpoint: h.checkpoint,
            reason: masked(h.reason),
            createdAt: h.createdAt.toISOString(),
          })),
          concerns: concernRows.map(({ concern: c, ownerName }) => ({
            id: c.id,
            severity: c.severity,
            status: c.status,
            source: c.source,
            summary: masked(c.summary),
            ownerName: ownerName ?? null,
            createdAt: c.createdAt.toISOString(),
          })),
          briefing: briefing
            ? {
                priority: briefing.priority,
                summary: masked(briefing.summary),
                risks: (briefing.risks ?? []).map((r) => ({
                  kind: r.kind,
                  title: masked(r.title),
                  detail: masked(r.detail),
                })),
                nextSteps: (briefing.nextSteps ?? []).map((n) => ({
                  title: masked(n.title),
                  detail: masked(n.detail),
                  who: n.who,
                  urgency: n.urgency,
                })),
              }
            : null,
        },
      };
    },
  });

  const getClientLedger = defineTool({
    name: "get_client_ledger",
    description: "Read the cross-channel client memory ledger (commitments, open requests, preferences, client memories, and discovery notes).",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const [proj] = await ctx.db.select({ clientId: projects.clientId }).from(projects).where(eq(projects.id, projectId));
      if (!proj) return { ok: false, error: "Book not found" };
      const [ledger, memRows, discRows] = await Promise.all([
        ledgerFor(ctx.db, { clientId: proj.clientId, projectId, audience: "staff", now: ctx.now }),
        ctx.db
          .select()
          .from(clientMemories)
          .where(and(eq(clientMemories.clientId, proj.clientId), isNull(clientMemories.removedAt)))
          .orderBy(desc(clientMemories.createdAt))
          .limit(30),
        ctx.db.select().from(discoveryNotes).where(eq(discoveryNotes.projectId, projectId)).orderBy(desc(discoveryNotes.createdAt)).limit(20),
      ]);
      return {
        ok: true,
        output: {
          commitments: ledger.commitments,
          openRequests: ledger.openRequests,
          preferences: ledger.preferences,
          risks: ledger.risks,
          memories: memRows.map((m) => ({ id: m.id, body: masked(m.note), createdAt: m.createdAt.toISOString() })),
          discoveryNotes: discRows.map((d) => ({ id: d.id, kind: d.kind, topic: d.topic, note: masked(d.text), createdAt: d.createdAt.toISOString() })),
        },
      };
    },
  });

  return [
    readEmail,
    listFiles,
    askFileTool,
    getCardThread,
    getBriefAnswers,
    getBookDetails,
    searchKnowledge,
    compareFilesTool,
    lookUpListingTool,
    getCandidates,
    getCallOptions,
    getCallTranscript,
    getHandoff,
    listProjectCards,
    getProjectHealthAndConcerns,
    getClientLedger,
  ] as const;
}
