// Policy-gated internal write tools for the CRM AI harness.
// Every mutation passes through gateCard / gateEscalation / gateAssignment and executes via actions.ts.
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { agentProposals, agentSessions, scheduledCalls } from "../../../db/schema";
import { FLOW_CALLS } from "../../../lib/agent";
import { nextCallWindow } from "../../../lib/ai-calls";
import { alike, MEMORY_LIMITS, noteProblem } from "../../../lib/ai-memory";
import { CARD_OWNERS, COMMENT_MENTIONS } from "../../../lib/ai-progress";
import { sourceRef } from "../../../lib/comment-sources";
import { dateIn } from "../../../lib/dates";
import { redactText, screenText, sensitiveIn } from "../../../lib/screen";
import { liveNotes } from "../../agent/memory";
import { addSystemProposal, pendingProposal } from "../../agent/proposals";
import { clientWordsIn, verifyCommentSources } from "../../comment-sources";
import { repeatedAiComment, withoutTagWords } from "../../comments";
import { callPreference } from "../../call-preference";
import { notify } from "../../notifications";
import { businessTimeZone } from "../../time-zone";
import {
  assignAiCard,
  commentAiCard,
  createAiCard,
  logDropped,
  queueAssignment,
  queueCardChange,
  queueCardComment,
  queueCardSuggestion,
  queueEscalation,
  raiseEscalation,
  updateAiCard,
} from "../actions";
import { autonomyFor, logAiAction } from "../autopilot";
import { callOptions } from "../calls";
import { COMMENTS_SPENT, gateAssignment, gateCard, gateEscalation } from "../policy";
import { activeOwner, resolveMentionTargets, suggestionKey } from "./write-helpers";
import { MAX_EXTRA_DAYS } from "../../../lib/roadmap";
import { DEPARTMENTS } from "../../../lib/roles";
import { suggestProductionCard } from "../production-cards";
import { settleCheckPoints } from "../file-checks";
import { logReportedCall } from "../reported-calls";
import { draftRoadmap } from "../roadmap";
import { defineTool } from "./types";

const date = z.iso.date();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (text: string) => redactText(text).text;

/** Builds policy-gated internal CRM write tools scoped to one `projectId`. */
export function projectWriteTools(options: {
  projectId: string;
  pmId: string | null;
  amId: string | null;
  unverifiedSource?: boolean;
}) {
  const { projectId, pmId, amId, unverifiedSource = false } = options;
  const fallback = pmId ?? amId;

  const commentCard = defineTool({
    name: "comment_card",
    description:
      "Post a grounded comment inside an existing task card's thread, tagging relevant roles and attaching verified source citations.",
    access: "write",
    autopilotKind: "card_changes",
    schema: z.strictObject({
      cardId: z.string().min(1).max(60),
      parentCommentId: z.string().max(60).nullable().optional(),
      message: z.string().min(1).max(1200),
      mentions: z.array(z.enum(COMMENT_MENTIONS)).max(4).optional(),
      sources: z.array(sourceRef).max(4).optional(),
      answerId: z
        .string()
        .regex(UUID)
        .nullable()
        .optional()
        .describe("The id under THE PM'S ANSWERS, when this comment passes that answer on to whoever must act on it."),
      rationale: z.string().min(1).max(300),
      evidence: z.array(z.string().max(200)).max(5),
    }),
    async execute(ctx, args) {
      const message = withoutTagWords(args.message);
      const sourcesInput = args.sources ?? [];
      if (await repeatedAiComment(ctx.db, args.cardId, { message, sources: sourcesInput }, ctx.now)) {
        await logDropped(ctx.db, {
          projectId,
          kind: "card_changes",
          summary: "Did not repeat a comment on a card",
          reasons: ["Already said on this card"],
          now: ctx.now,
        });
        return { ok: false, verdict: "drop", error: "A similar comment was already posted on this card recently." };
      }

      const verifiedSources = await verifyCommentSources(ctx.db, projectId, sourcesInput);
      const clientWords = await clientWordsIn(ctx.db, verifiedSources, ctx.now);
      const key = `comment:${args.cardId}:${createHash("sha256").update(message).digest("hex").slice(0, 16)}`;
      const verdict = await gateCard(ctx.db, {
        type: "comment_card",
        projectId,
        cardId: args.cardId,
        parentCommentId: args.parentCommentId,
        message,
        answerId: args.answerId,
        clientWords,
        key,
        unverifiedSource,
        now: ctx.now,
        env: ctx.env,
      });

      if (verdict.verdict === "drop" || !verdict.card) {
        await logDropped(ctx.db, {
          projectId,
          kind: "card_changes",
          summary: "Stopped a comment on a card",
          reasons: verdict.reasons,
          now: ctx.now,
        });
        const owner = pmId ? await activeOwner(ctx.db, pmId, amId) : amId;
        if (verdict.reasons.includes(COMMENTS_SPENT) && owner) {
          // Once a day for each card, or a retry in other words would tell them again.
          await notify(ctx.db, {
            recipientId: owner,
            actorType: "ai",
            kind: "ai_escalation",
            title: "A comment by the AI was held back: it has posted its comments on this book for today",
            body: message.slice(0, 300),
            href: `/projects/${projectId}/tasks/${args.cardId}`,
            entityType: "task",
            entityId: args.cardId,
            dedupeKey: `comment-held:${args.cardId}:${dateIn(businessTimeZone(), ctx.now)}`,
          });
        }
        return {
          ok: false,
          verdict: "drop",
          error: verdict.reasons.includes(COMMENTS_SPENT)
            ? `${COMMENTS_SPENT}. If someone must act on this, put it on a card of its own with create_card. Either way keep it in your plan as a step for that person.`
            : verdict.reasons.join("; ") || "Comment refused by policy gate",
        };
      }

      const { mentionIds, mentionNames } = await resolveMentionTargets(ctx.db, {
        card: verdict.card,
        targets: args.mentions ?? ["owner"],
        pmId,
        amId,
      });
      const rationale = clean(args.rationale);
      const evidence = args.evidence.map(clean);

      if (verdict.verdict === "queue") {
        await queueCardComment(ctx.db, {
          card: verdict.card,
          parentId: verdict.parentCommentId ?? null,
          message,
          mentionIds,
          mentionNames,
          sources: verifiedSources,
          rationale,
          evidence,
          reasons: verdict.reasons,
          mode: verdict.mode,
          key,
          now: ctx.now,
        });
        return {
          ok: true,
          verdict: "queue",
          output: { cardTitle: verdict.card.title, reasons: verdict.reasons },
        };
      }

      await commentAiCard(ctx.db, {
        card: verdict.card,
        parentId: verdict.parentCommentId ?? null,
        message,
        mentionIds,
        sources: verifiedSources,
        rationale,
        answerId: args.answerId,
        clientWords,
        key,
        now: ctx.now,
      });
      return {
        ok: true,
        verdict: "execute",
        output: { cardTitle: verdict.card.title, mentionNames, sourcesCount: verifiedSources.length },
      };
    },
  });

  const settleFileCheck = defineTool({
    name: "settle_file_check",
    description:
      "After a person replied that points of a card's `fileCheck` are wrong or do not matter, stop raising them on that card. Only for what they said: never because you disagree, or because a fix was promised.",
    access: "write",
    autopilotKind: "card_changes",
    schema: z.strictObject({
      cardId: z.string().regex(UUID),
      commentId: z.string().regex(UUID).describe("The person's comment that says so."),
      keys: z.array(z.string().min(1).max(80)).min(1).max(12).describe("The `key` of each point, from `fileCheck.problems`."),
    }),
    async execute(ctx, args) {
      const settled = await settleCheckPoints(ctx.db, { ...args, projectId, now: ctx.now });
      return settled.ok ? { ok: true, verdict: "execute", output: { settled: settled.settled } } : { ok: false, verdict: "drop", error: settled.error };
    },
  });

  const updateCard = defineTool({
    name: "update_card",
    description: "Propose or apply a stage move or date update on an existing task card. `revisions` is for client work in `waiting` that the client has asked to change, `completed` for client work in `waiting` that the client has approved as final: both are always left for the PM to approve.",
    access: "write",
    autopilotKind: "card_changes",
    schema: z.strictObject({
      cardId: z.string().min(1).max(60),
      startDate: date.nullable().optional(),
      dueDate: date.nullable().optional(),
      stage: z.enum(["todo", "in_progress", "revisions", "completed"]).optional(),
      rationale: z.string().min(1).max(300),
      evidence: z.array(z.string().max(200)).max(5),
    }),
    async execute(ctx, args) {
      const verdict = await gateCard(ctx.db, {
        type: "update_card",
        projectId,
        cardId: args.cardId,
        changes: {
          startDate: args.startDate,
          dueDate: args.dueDate,
          stage: args.stage,
        },
        unverifiedSource,
        now: ctx.now,
        env: ctx.env,
      });

      if (verdict.verdict === "drop" || !verdict.card) {
        await logDropped(ctx.db, {
          projectId,
          kind: "card_changes",
          summary: "Stopped a card change",
          reasons: verdict.reasons,
          now: ctx.now,
        });
        return {
          ok: false,
          verdict: "drop",
          error: verdict.reasons.join("; ") || "Card update refused by policy gate",
        };
      }

      const changes = { startDate: args.startDate, dueDate: args.dueDate, stage: args.stage };
      const rationale = clean(args.rationale);
      const evidence = args.evidence.map(clean);

      if (verdict.verdict === "queue") {
        await queueCardChange(ctx.db, {
          card: verdict.card,
          changes,
          rationale,
          evidence,
          reasons: verdict.reasons,
          mode: verdict.mode,
          now: ctx.now,
        });
        return { ok: true, verdict: "queue", output: { cardTitle: verdict.card.title, reasons: verdict.reasons } };
      }

      await updateAiCard(ctx.db, { card: verdict.card, changes, rationale, now: ctx.now });
      return { ok: true, verdict: "execute", output: { cardTitle: verdict.card.title, changes } };
    },
  });

  const createCard = defineTool({
    name: "create_card",
    description:
      "Create a new follow-up task card ONLY when no existing open card covers the work (prefer comment_card whenever an existing card fits).",
    access: "write",
    autopilotKind: "card_changes",
    schema: z.strictObject({
      title: z.string().min(1).max(120),
      description: z.string().min(1).max(600),
      priority: z.enum(["low", "medium", "high"]),
      estimatedHours: z.number().min(0.25).max(16),
      dueDate: date.nullable(),
      relatedCardId: z.string().max(60).nullable(),
      owner: z.enum(CARD_OWNERS),
      rationale: z.string().min(1).max(300),
      evidence: z.array(z.string().max(200)).max(5),
    }),
    async execute(ctx, args) {
      const verdict = await gateCard(ctx.db, {
        type: "create_card",
        projectId,
        title: args.title,
        description: args.description,
        dueDate: args.dueDate,
        relatedCardId: args.relatedCardId,
        unverifiedSource,
        now: ctx.now,
        env: ctx.env,
      });

      if (verdict.verdict === "drop") {
        await logDropped(ctx.db, {
          projectId,
          kind: "card_changes",
          summary: `Stopped a card: ${clean(args.title)}`,
          reasons: verdict.reasons,
          now: ctx.now,
        });
        return {
          ok: false,
          verdict: "drop",
          error: verdict.reasons.join("; ") || "Card creation refused by policy gate",
        };
      }

      const rationale = clean(args.rationale);
      const evidence = args.evidence.map(clean);

      if (verdict.verdict === "queue") {
        await queueCardSuggestion(ctx.db, {
          projectId,
          title: args.title,
          description: args.description,
          priority: args.priority,
          rationale,
          evidence,
          reasons: verdict.reasons,
          mode: verdict.mode,
          now: ctx.now,
        });
        return { ok: true, verdict: "queue", output: { title: args.title, reasons: verdict.reasons } };
      }

      let ownerId: string | null = null;
      if (args.owner === "pm") ownerId = pmId ?? fallback;
      else if (args.owner === "am") ownerId = amId ?? fallback;
      else if (verdict.related) ownerId = (await activeOwner(ctx.db, verdict.related.assigneeId, fallback)) ?? fallback;
      else ownerId = fallback;

      if (!ownerId) {
        await queueCardSuggestion(ctx.db, {
          projectId,
          title: args.title,
          description: args.description,
          priority: args.priority,
          rationale,
          evidence,
          reasons: ["The book has no PM or AM to own the card"],
          mode: verdict.mode,
          now: ctx.now,
        });
        return { ok: true, verdict: "queue", output: { title: args.title, reasons: ["No PM or AM assigned"] } };
      }

      await createAiCard(ctx.db, {
        projectId,
        title: args.title,
        description: args.description,
        priority: args.priority,
        estimatedHours: args.estimatedHours,
        dueDate: args.dueDate,
        related: verdict.related ?? null,
        ownerId,
        rationale,
        now: ctx.now,
      });
      return { ok: true, verdict: "execute", output: { title: args.title, ownerId } };
    },
  });

  const logReportedCallTool = defineTool({
    name: "log_reported_call",
    description:
      "Log a call or message with the client that a person reported in a comment on a card. It goes into the client's history, and your understanding of it is posted under their comment for them to check. Only what the comment says: never fill a gap. Once per comment.",
    access: "write",
    autopilotKind: "card_changes",
    schema: z.strictObject({
      commentId: z.string().regex(UUID),
      kind: z.enum(["call", "message"]),
      calledOn: date.nullable().describe("The day it happened, only when the comment says it was not the day it was written. Otherwise null."),
      calledAt: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .nullable()
        .describe("The time the comment gives, as 24-hour HH:MM exactly as they said it, with no time zone change. Null when it gives none."),
      clientSaid: z
        .string()
        .min(1)
        .max(600)
        .describe("What the client has, wants and asked, in two or three plain sentences, such as: They have no website and only use Facebook. They want something simple that readers can find. Never which topics came up, and not what is under agreed or stillOpen. For a correction, everything they said on the call, not only what changed."),
      agreed: z.array(z.string().min(1).max(200)).max(8).describe("Every point agreed, leaving none out."),
      clientWillDo: z
        .array(z.string().min(1).max(200))
        .max(4)
        .optional()
        .describe("What the client said they would send or do, one full sentence each, with the date worked out when they gave one, such as: The client will email an author photo in the week of 4 January 2027. It is kept as a fact for a person to confirm, so do not `remember` it again."),
      price: z.string().max(80).nullable(),
      deadline: date.nullable(),
      stillOpen: z
        .array(z.string().min(1).max(200))
        .max(5)
        .describe("Talked about without agreeing, or something we promised to find out."),
      unclear: z
        .array(z.string().min(1).max(200))
        .max(3)
        .describe("Full questions for the person who wrote the comment, only where the comment is missing or contradicts something needed. Never what it already settles or what belongs under stillOpen. Usually empty."),
      corrects: z.boolean(),
      earlierFacts: z
        .array(z.strictObject({ factId: z.string().regex(UUID), stillTrue: z.boolean() }))
        .max(20)
        .optional()
        .describe("Only for a correction: each fact in WHAT YOU KNOW that came from the earlier report, and whether it still holds. One that does not is ended, so `remember` what is true instead."),
    }),
    async execute(ctx, args) {
      const done = await logReportedCall(ctx.db, {
        ...args,
        clientSaid: clean(args.clientSaid),
        earlierFacts: args.earlierFacts ?? [],
        agreed: args.agreed.map(clean),
        clientWillDo: (args.clientWillDo ?? []).map(clean),
        stillOpen: args.stillOpen.map(clean),
        unclear: args.unclear.map(clean),
        projectId,
        now: ctx.now,
        env: ctx.env,
      });
      return done.ok
        ? { ok: true, verdict: "execute", output: { posted: done.reply } }
        : { ok: false, verdict: "drop", error: done.error };
    },
  });

  const suggestProduction = defineTool({
    name: "suggest_production_card",
    description:
      "Suggest new work for the production team that was agreed with the client and is on no card, such as an author website. It goes to the head of the department once the PM or AM approves. Say what to make and what the client wants, never the price.",
    access: "write",
    autopilotKind: "card_changes",
    schema: z.strictObject({
      title: z.string().min(1).max(120),
      description: z
        .string()
        .min(1)
        .max(1000)
        .describe(
          "The whole text of the card, for the person who will do the work: what to make, each thing the client asked for, and what is still to be found out. Not why you suggest it, where you noticed it, or any record id.",
        ),
      department: z.enum(DEPARTMENTS),
      dueDate: date.nullable(),
      priority: z.enum(["low", "medium", "high"]),
      rationale: z.string().min(1).max(300),
      evidence: z.array(z.string().max(200)).min(1).max(5),
    }),
    async execute(ctx, args) {
      const made = await suggestProductionCard(ctx.db, {
        projectId,
        title: clean(args.title),
        description: clean(args.description),
        department: args.department,
        dueDate: args.dueDate,
        priority: args.priority,
        reason: clean(args.rationale),
        evidence: args.evidence.map(clean),
        now: ctx.now,
        env: ctx.env,
      });
      return made.ok
        ? { ok: true, verdict: "queue", output: { title: args.title, wouldGoTo: made.owner ?? "the PM" } }
        : { ok: false, verdict: "drop", error: made.error };
    },
  });

  const escalateToTeam = defineTool({
    name: "escalate_to_team",
    description:
      "Raise an internal escalation card for the PM and/or AM when client input needs human attention (complaint, refund, scope, or low-confidence question).",
    access: "write",
    autopilotKind: "escalation",
    schema: z.strictObject({
      to: z.enum(["pm", "am", "both"]),
      title: z.string().min(1).max(120),
      summary: z.string().min(1).max(600),
      rationale: z.string().min(1).max(300),
      evidence: z.array(z.string().max(200)).max(5),
    }),
    async execute(ctx, args) {
      const verdict = await gateEscalation(ctx.db, projectId, ctx.env);
      const req = {
        projectId,
        to: args.to,
        title: clean(args.title),
        summary: clean(args.summary),
        rationale: clean(args.rationale),
        evidence: args.evidence.map(clean),
        now: ctx.now,
      };

      if (verdict.verdict === "drop") {
        await logDropped(ctx.db, {
          projectId,
          kind: "escalation",
          summary: req.title,
          reasons: verdict.reasons,
          now: ctx.now,
        });
        return { ok: false, verdict: "drop", error: verdict.reasons.join("; ") || "Escalation blocked by policy" };
      }

      if (verdict.verdict === "queue") {
        await queueEscalation(ctx.db, { ...req, reasons: verdict.reasons, mode: verdict.mode });
        return { ok: true, verdict: "queue", output: { title: req.title, reasons: verdict.reasons } };
      }

      await raiseEscalation(ctx.db, req);
      return { ok: true, verdict: "execute", output: { title: req.title } };
    },
  });

  const assignCard = defineTool({
    name: "assign_card",
    description:
      "Give a client-work card that no head or team member has yet to its department head, as named by get_candidates. Never use it to move a card a head or team member already has: the head decides who does the work.",
    access: "write",
    autopilotKind: "assignment",
    schema: z.strictObject({
      cardId: z.string().regex(UUID, "Must be a valid card UUID"),
      staffId: z.string().regex(UUID, "Must be a valid staff UUID"),
      rationale: z.string().min(1).max(300),
      evidence: z.array(z.string().max(200)).max(5),
    }),
    async execute(ctx, args) {
      const verdict = await gateAssignment(ctx.db, {
        projectId,
        cardId: args.cardId,
        staffId: args.staffId,
        now: ctx.now,
        env: ctx.env,
      });
      if (verdict.verdict === "drop" || !verdict.card || !verdict.person) {
        await logDropped(ctx.db, {
          projectId,
          kind: "assignment",
          summary: "Stopped a choice of owner",
          reasons: verdict.reasons,
          now: ctx.now,
        });
        return {
          ok: false,
          verdict: "drop",
          error: verdict.reasons.join("; ") || "Assignment refused by policy gate",
        };
      }

      const rationale = sensitiveIn(args.rationale).length > 0 ? "(withheld)" : clean(args.rationale);
      const evidence = args.evidence.map((e) => (sensitiveIn(e).length > 0 ? "(withheld)" : clean(e)));
      const to = { id: verdict.person.id, name: verdict.person.name };

      if (verdict.verdict === "queue") {
        await queueAssignment(ctx.db, {
          card: verdict.card,
          to,
          rationale,
          evidence,
          reasons: verdict.reasons,
          mode: verdict.mode,
          now: ctx.now,
        });
        return {
          ok: true,
          verdict: "queue",
          output: { cardTitle: verdict.card.title, to: to.name, reasons: verdict.reasons },
        };
      }

      await assignAiCard(ctx.db, {
        card: verdict.card,
        to,
        from: verdict.from,
        rationale,
        now: ctx.now,
      });
      return {
        ok: true,
        verdict: "execute",
        output: { cardTitle: verdict.card.title, to: to.name },
      };
    },
  });

  const queueCall = defineTool({
    name: "queue_call",
    description:
      "Queue or suggest a voice call from June (only for a flow currently listed as due by get_call_options).",
    access: "write",
    autopilotKind: "call_queue",
    schema: z.strictObject({
      flow: z.enum(["brief_gathering", "status_update"]),
      rationale: z.string().min(1).max(300),
      evidence: z.array(z.string().max(200)).max(5),
    }),
    async execute(ctx, args) {
      const autonomy = await autonomyFor(ctx.db, "call_queue", projectId, ctx.env);
      if (autonomy.mode === "off") {
        return {
          ok: false,
          verdict: "drop",
          error: autonomy.why ?? "Queueing calls is switched off",
        };
      }

      const options = await callOptions(ctx.db, projectId, ctx.now, ctx.env);
      const option = options.find((o) => o.flow === args.flow);
      const preference = await callPreference(ctx.db, projectId, ctx.env);
      const window = nextCallWindow(ctx.now, preference.zone, preference.hours, 30, preference.days);
      const rationale = sensitiveIn(args.rationale).length > 0 ? "(withheld)" : clean(args.rationale);

      if (!option || !window) {
        const reason = option ? "No call hours are coming up" : "That kind of call is not currently due";
        await logAiAction(ctx.db, {
          projectId,
          kind: "call_queue",
          mode: "off",
          decision: "dropped",
          summary: "Stopped a call from being queued",
          reason,
          now: ctx.now,
        });
        return { ok: false, verdict: "drop", error: reason };
      }

      const state = autonomy.mode === "auto" ? "queued" : "held";
      const [made] = await ctx.db
        .insert(scheduledCalls)
        .values({
          projectId,
          flow: option.flow,
          state,
          earliestAt: window.earliestAt,
          latestAt: window.latestAt,
          reason: state === "held" ? `Suggested by the AI: ${rationale}` : rationale,
          createdAt: ctx.now,
        })
        .onConflictDoNothing()
        .returning({ id: scheduledCalls.id });

      if (!made) {
        return {
          ok: false,
          verdict: "drop",
          error: "A call of this kind is already queued or held",
        };
      }

      await logAiAction(ctx.db, {
        projectId,
        kind: "call_queue",
        mode: autonomy.mode,
        decision: state === "queued" ? "executed" : "queued",
        summary: `${state === "queued" ? "Queued" : "Suggested"} a ${FLOW_CALLS[option.flow].toLowerCase().replace(/s$/, "")}`,
        reason: rationale,
        payload: { type: "queue_call", callId: made.id, flow: option.flow },
        undo: { type: "cancel_call", callId: made.id },
        now: ctx.now,
      });

      return {
        ok: true,
        verdict: state === "queued" ? "execute" : "queue",
        output: {
          callId: made.id,
          flow: option.flow,
          state,
          note:
            state === "queued"
              ? "Queued. June rings by herself in the client's call hours. It is not waiting for anyone's approval."
              : "Suggested only. Nobody is rung until a person approves it.",
        },
      };
    },
  });

  const flagScopeIssue = defineTool({
    name: "flag_scope_issue",
    description:
      "Flag a genuine ambiguity, handoff/brief contradiction, scope mismatch, special request, or timeline risk for staff review.",
    access: "write",
    autopilotKind: "card_changes",
    schema: z.strictObject({
      flagKind: z.enum(["ambiguity", "contradiction", "scope_mismatch", "special_request", "risk"]),
      title: z.string().min(1).max(120),
      detail: z.string().min(1).max(600),
      severity: z.enum(["low", "medium", "high"]),
      evidence: z.array(z.string().max(200)).max(5),
    }),
    async execute(ctx, args) {
      if (screenText(`${args.title}\n${args.detail}`).length > 0) {
        return { ok: false, verdict: "drop", error: "The flag text reads like sensitive details" };
      }
      const key = suggestionKey("flag", args.title);
      const existing = await pendingProposal(ctx.db, projectId, key);
      if (existing) {
        return {
          ok: false,
          verdict: "drop",
          error: "This issue is already flagged for staff review",
        };
      }

      const title = clean(args.title);
      const detail = clean(args.detail);
      const evidence = args.evidence.map(clean);
      const proposalId = await addSystemProposal(
        ctx.db,
        projectId,
        {
          kind: "scope_flag",
          key,
          flagKind: args.flagKind,
          title,
          detail,
          evidence,
          severity: args.severity,
        },
        ctx.now,
        { key },
      );

      await logAiAction(ctx.db, {
        projectId,
        kind: "card_changes",
        mode: "suggest",
        decision: "queued",
        summary: `Flagged ${args.flagKind.replace("_", " ")}: ${title}`,
        reason: detail,
        proposalId,
        now: ctx.now,
      });

      return { ok: true, verdict: "queue", output: { proposalId, title } };
    },
  });

  const proposeMemoryNote = defineTool({
    name: "propose_memory_note",
    description:
      "Propose a short, durable client preference note from an ended phone call for human approval (never auto-applied).",
    access: "write",
    schema: z.strictObject({
      sessionId: z.string().regex(UUID, "Must be a valid session UUID"),
      note: z.string().min(1).max(160),
      evidence: z.string().min(1).max(200),
    }),
    async execute(ctx, args) {
      const [session] = await ctx.db
        .select({ id: agentSessions.id, clientId: agentSessions.clientId })
        .from(agentSessions)
        .where(and(eq(agentSessions.id, args.sessionId), eq(agentSessions.projectId, projectId)));
      if (!session) {
        return { ok: false, verdict: "drop", error: "Call session not found on this book" };
      }

      const note = args.note.trim();
      const problem = noteProblem(note);
      if (problem) {
        return { ok: false, verdict: "drop", error: problem };
      }

      const existing = [...(await liveNotes(ctx.db, session.clientId, ctx.now))];
      const pending = await ctx.db
        .select({ payload: agentProposals.payload })
        .from(agentProposals)
        .where(and(eq(agentProposals.projectId, projectId), eq(agentProposals.status, "pending")));
      for (const p of pending) {
        if (p.payload.kind === "memory_note") existing.push(p.payload.note);
      }

      if (existing.length >= MEMORY_LIMITS.perClient) {
        return { ok: false, verdict: "drop", error: "Client already has the maximum number of memory notes" };
      }
      if (existing.some((e) => alike(e, note))) {
        return { ok: false, verdict: "drop", error: "A similar memory note is already saved or pending" };
      }

      const safeEvidence = sensitiveIn(args.evidence).length > 0 ? "(withheld)" : clean(args.evidence);
      const [inserted] = await ctx.db
        .insert(agentProposals)
        .values({
          source: "call",
          sessionId: session.id,
          projectId,
          payload: { kind: "memory_note", note, evidence: safeEvidence },
          createdAt: ctx.now,
        })
        .returning({ id: agentProposals.id });

      return { ok: true, verdict: "queue", output: { proposalId: inserted.id, note } };
    },
  });

  const draftRoadmapTool = defineTool({
    name: "draft_roadmap",
    description:
      "Draft dates for all the client work that can be dated now, for the PM to approve. The order, the usual times and the check against the client's date are worked out for you. Pass `extra` only for work that a form, the handoff or a call shows needs longer than usual.",
    access: "write",
    autopilotKind: "card_changes",
    schema: z.strictObject({
      extra: z
        .array(
          z.strictObject({
            cardId: z.string().regex(UUID, "Must be a valid card UUID"),
            days: z.number().int().min(1).max(MAX_EXTRA_DAYS),
            reason: z.string().min(1).max(200),
          }),
        )
        .max(10),
    }),
    async execute(ctx, args) {
      const extra = new Map(
        args.extra.map((e) => [e.cardId, { days: e.days, reason: sensitiveIn(e.reason).length > 0 ? "(withheld)" : clean(e.reason) }]),
      );
      const made = await draftRoadmap(ctx.db, { projectId, extra, now: ctx.now, env: ctx.env });
      return made.ok
        ? { ok: true, verdict: "queue", output: made.output }
        : { ok: false, verdict: "drop", error: made.reasons.join("; ") };
    },
  });

  return [
    commentCard,
    settleFileCheck,
    updateCard,
    createCard,
    logReportedCallTool,
    suggestProduction,
    escalateToTeam,
    assignCard,
    draftRoadmapTool,
    queueCall,
    flagScopeIssue,
    proposeMemoryNote,
  ] as const;
}
