// Phase 3 unified per-project event-driven coordinator.
// Consolidates inbound email triage, progress updates, card assignment, brief gap review,
// and call planning into a single bounded, cache-friendly multi-turn run per active book.
import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";

import type { Db } from "../../../db/client";
import {
  agentSessions,
  aiHarnessRuns,
  briefs,
  emails,
  formResponses,
  projects,
  staffUsers,
  tasks,
} from "../../../db/schema";
import { AUTOPILOT_LIMITS } from "../../../lib/ai-autopilot";
import { dateIn } from "../../../lib/dates";
import { redactText } from "../../../lib/screen";
import type { AgentServices } from "../../agent/services";
import type { Mailbox } from "../../mail";
import { businessTimeZone } from "../../time-zone";
import { autonomyFor, isHandsOff } from "../autopilot";
import { callOptions, type CallOption } from "../calls";
import { alreadyActed } from "../policy";
import type { AiConfig, AiProvider } from "../provider";
import { candidatesFor, isProduction, loadOf, staffLoads } from "../staffing";
import { draftClientEmailTool } from "./client-comms";
import { policyHooks } from "./hooks";
import { buildCompactSnapshot } from "./pilot";
import { loadPlaybookTool, PLAYBOOK_CATALOG } from "./playbooks";
import { projectReadTools } from "./read-tools";
import { runHarness } from "./runner";
import type { HarnessResult } from "./types";
import { projectWriteTools } from "./write-tools";

const LOOK_BACK_HOURS = 72;
const RECENT_DAYS = 7;
const RETRY_AFTER_MS = 60 * 60 * 1000;
const MAX_FAILURES = 3;
const COORDINATOR_PROMPT_VERSION = "harness-coordinator-1";

export const PROJECT_COORDINATOR_PROMPT = `You are the unified Book Coordinator for a publishing and ghostwriting CRM. Events or pending work were detected on an active book.

${PLAYBOOK_CATALOG}

How to work:
1. You start with a compact snapshot of the book and a list of PENDING TRIGGERS (exact IDs of new emails, ended calls, assignable cards, due calls, or recent board/brief updates).
2. Load a playbook with \`load_playbook\` only if a trigger matches its domain, and use read tools (\`read_email\`, \`get_card_thread\`, \`list_files\`, \`ask_file\`, \`compare_files\`, \`get_brief_answers\`, \`get_book_details\`, \`search_knowledge\`, \`get_candidates\`, \`get_call_options\`, \`get_call_transcript\`, \`look_up_listing\`) on demand for the triggering items ONLY. Do not poll unrelated cards.
3. Comment-first: prefer \`comment_card\` on an existing open card over \`create_card\`. Tag relevant roles (\`owner\`, \`pm\`, \`am\`, \`members\`) and cite verified \`sources\`.
4. Client replies: when an inbound email needs a reply and \`senderVerified\` is true, call \`draft_client_email\` with a brief, non-sensitive instruction. Never write client-facing prose directly. If \`senderVerified\` is false, or the client is upset or asking about refunds/legal/cancellation/pricing/scope, do NOT auto-reply — comment or call \`escalate_to_team\`.
5. Assignment & Calls: when assignable cards are listed, call \`get_candidates\` and \`assign_card\` for clear matches. When calls are due, check \`get_call_options\` and call \`queue_call\` only if a call is genuinely helpful.
6. Brief/Handoff Gaps: use \`flag_scope_issue\` only for genuine contradictions, ambiguities, or scope mismatches not covered by normal process.
7. Keep your final response to 1–2 concise sentences summarizing what you inspected and did.`;

export type CoordinatorTriggers = {
  hasTriggers: boolean;
  triggerKey: string;
  triggerKind: string;
  inboundEmails: {
    id: string;
    subject: string;
    occurredAt: string;
    senderVerified: boolean | null;
    automatic: boolean;
    messageId: string;
    address: string;
    inReplyTo: string | null;
    body: string | null;
  }[];
  endedCalls: { id: string; flow: string; endedAt: string }[];
  assignableCardIds: { cardId: string; title: string; currentOwnerId: string }[];
  dueCallFlows: CallOption[];
  updatedCards: { id: string; title: string; stage: string; updatedAt: string }[];
  updatedBriefs: { type: string; status: string; updatedAt: string }[];
  newForms: { id: string; form: string; submittedAt: string }[];
};

/**
 * Collects all pending event signals for one active book in a single pass
 * and computes a deterministic fingerprint (`triggerKey`) for idempotency.
 */
export async function collectProjectTriggers(
  db: Db,
  projectId: string,
  options: { now?: Date; env?: Record<string, string | undefined> } = {},
): Promise<CoordinatorTriggers> {
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  const today = dateIn(businessTimeZone(), now);

  const [lastDone] = await db
    .select({ startedAt: aiHarnessRuns.startedAt })
    .from(aiHarnessRuns)
    .where(
      and(
        eq(aiHarnessRuns.agent, "project_coordinator"),
        eq(aiHarnessRuns.projectId, projectId),
        inArray(aiHarnessRuns.status, ["completed", "stopped_max_steps", "stopped_loop"]),
      ),
    )
    .orderBy(desc(aiHarnessRuns.startedAt))
    .limit(1);

  const sinceEmail = new Date(
    Math.max(
      now.getTime() - LOOK_BACK_HOURS * 3_600_000,
      lastDone ? lastDone.startedAt.getTime() : 0,
    ),
  );
  const rawEmails = await db
    .select()
    .from(emails)
    .where(
      and(
        eq(emails.projectId, projectId),
        eq(emails.state, "received"),
        gt(emails.occurredAt, sinceEmail),
      ),
    )
    .orderBy(desc(emails.occurredAt))
    .limit(5);

  const inboundEmails = [];
  for (const e of rawEmails) {
    if (await alreadyActed(db, `reply:${e.id}`)) continue;
    inboundEmails.push({
      id: e.id,
      subject: redactText(e.subject).text,
      occurredAt: e.occurredAt.toISOString(),
      senderVerified: e.senderVerified,
      automatic: e.automatic,
      messageId: e.messageId,
      address: e.address,
      inReplyTo: e.inReplyTo,
      body: e.body,
    });
  }

  const sinceCalls = new Date(
    Math.max(
      now.getTime() - RECENT_DAYS * 86_400_000,
      lastDone ? lastDone.startedAt.getTime() : 0,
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

  const sinceActivity = lastDone
    ? lastDone.startedAt
    : new Date(now.getTime() - 24 * 3_600_000);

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
    inboundEmails.length > 0 ||
    endedCalls.length > 0 ||
    assignableCardIds.length > 0 ||
    dueCallFlows.length > 0 ||
    updatedCards.length > 0 ||
    updatedBriefs.length > 0 ||
    newForms.length > 0;

  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        inboundEmails: inboundEmails.map((e) => e.id),
        endedCalls: endedCalls.map((c) => c.id),
        assignableCardIds: assignableCardIds.map((a) => `${a.cardId}:${a.currentOwnerId}`),
        dueCallFlows: dueCallFlows.map((d) => d.flow),
        updatedCards: updatedCards.map((c) => `${c.id}:${c.updatedAt}`),
        updatedBriefs: updatedBriefs.map((b) => `${b.type}:${b.updatedAt}`),
        newForms: newForms.map((f) => f.id),
      }),
    )
    .digest("hex")
    .slice(0, 20);

  const triggerKind =
    inboundEmails.length > 0
      ? "inbound_email"
      : endedCalls.length > 0
        ? "ended_call"
        : newForms.length > 0 || updatedBriefs.length > 0
          ? "brief_update"
          : assignableCardIds.length > 0
            ? "assignment"
            : dueCallFlows.length > 0
              ? "call_planning"
              : "project_activity";

  return {
    hasTriggers,
    triggerKey: `coordinator:${projectId}:${fingerprint}`,
    triggerKind,
    inboundEmails,
    endedCalls,
    assignableCardIds,
    dueCallFlows,
    updatedCards,
    updatedBriefs,
    newForms,
  };
}

export type CoordinatorOutcome =
  | { status: "skipped"; reason: string }
  | { status: "done"; result: HarnessResult }
  | { status: "failed"; error: string };

/** Runs the unified Phase 3 coordinator on one active book. */
export async function runProjectCoordinator(
  db: Db,
  provider: AiProvider,
  config: AiConfig,
  projectId: string,
  options: {
    force?: boolean;
    mailbox?: (() => Mailbox) | null;
    services?: AgentServices;
    env?: Record<string, string | undefined>;
    now?: Date;
  } = {},
): Promise<CoordinatorOutcome> {
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  if (await isHandsOff(db, projectId)) return { status: "skipped", reason: "hands_off" };

  const built = await buildCompactSnapshot(db, projectId, now);
  if (!built || built.project.state !== "active") {
    return { status: "skipped", reason: "not_active" };
  }

  const triggers = await collectProjectTriggers(db, projectId, { now, env });
  if (!options.force && !triggers.hasTriggers) {
    return { status: "skipped", reason: "nothing_changed" };
  }

  const triggerKey = options.force
    ? `coordinator:${projectId}:force:${now.toISOString()}`
    : triggers.triggerKey;

  if (!options.force) {
    const existing = await db
      .select({ status: aiHarnessRuns.status, startedAt: aiHarnessRuns.startedAt })
      .from(aiHarnessRuns)
      .where(eq(aiHarnessRuns.triggerKey, triggerKey))
      .orderBy(desc(aiHarnessRuns.startedAt));
    if (existing.some((r) => r.status === "completed" || r.status === "stopped_max_steps" || r.status === "stopped_loop")) {
      return { status: "skipped", reason: "already_handled" };
    }
    const failures = existing.filter((r) => r.status === "failed");
    if (failures.length >= MAX_FAILURES) return { status: "skipped", reason: "gave_up" };
    if (failures[0] && now.getTime() - failures[0].startedAt.getTime() < RETRY_AFTER_MS) {
      return { status: "skipped", reason: "retry_later" };
    }
  }

  const primaryInbound = triggers.inboundEmails[0] ?? null;
  const unverifiedSource = primaryInbound ? primaryInbound.senderVerified !== true : false;

  const triggerSection = {
    inboundEmails: triggers.inboundEmails.map((e) => ({
      emailId: e.id,
      subject: e.subject,
      occurredAt: e.occurredAt,
      senderVerified: e.senderVerified,
      automatic: e.automatic,
    })),
    endedCalls: triggers.endedCalls,
    assignableCards: triggers.assignableCardIds,
    dueCallFlows: triggers.dueCallFlows,
    updatedCards: triggers.updatedCards,
    updatedBriefs: triggers.updatedBriefs,
    newForms: triggers.newForms,
  };

  const userMessage = [
    JSON.stringify(built.snapshot, null, 2),
    "",
    "PENDING TRIGGERS FOR THIS RUN:",
    JSON.stringify(triggerSection, null, 2),
    "",
    options.force && !triggers.hasTriggers
      ? "Manual coordinator check requested: inspect open cards and brief status as needed."
      : "Inspect only the items listed in PENDING TRIGGERS, load a playbook if helpful, and stop once handled.",
  ].join("\n");

  const readTools = projectReadTools({ projectId, services: options.services });
  const writeTools = projectWriteTools({
    projectId,
    pmId: built.project.pmId,
    amId: built.project.amId,
    unverifiedSource,
  });

  const tools = [
    loadPlaybookTool(),
    ...readTools,
    ...writeTools,
    ...(primaryInbound
      ? [
          draftClientEmailTool(provider, config, {
            projectId,
            key: `reply:${primaryInbound.id}`,
            answering: {
              emailId: primaryInbound.id,
              messageId: primaryInbound.messageId,
              address: primaryInbound.address,
              senderVerified: primaryInbound.senderVerified,
              automatic: primaryInbound.automatic,
              thread: primaryInbound.inReplyTo ?? primaryInbound.messageId,
              text: redactText(primaryInbound.body ?? "").text,
              classification: { intent: "other", confidence: 0.85, upset: false },
            },
            mailbox: options.mailbox,
            env,
            now,
          }),
        ]
      : []),
  ];

  try {
    const result = await runHarness(db, provider, {
      agent: "project_coordinator",
      projectId,
      trigger: triggers.triggerKind,
      triggerKey,
      model: config.analysisModel,
      promptVersion: COORDINATOR_PROMPT_VERSION,
      system: PROJECT_COORDINATOR_PROMPT,
      initialUserMessage: userMessage,
      tools,
      hooks: policyHooks(db, { env, now }),
      maxSteps: 10,
      now,
      env,
    });
    if (result.status === "failed") {
      return { status: "failed", error: result.error ?? "Coordinator run failed" };
    }
    return { status: "done", result };
  } catch (err) {
    return { status: "failed", error: err instanceof Error ? err.message : String(err) };
  }
}

/** Worker batch entry point: runs the unified coordinator across active books with pending triggers. */
export async function coordinateChanged(
  db: Db,
  provider: AiProvider,
  config: AiConfig,
  options: {
    mailbox?: (() => Mailbox) | null;
    services?: AgentServices;
    env?: Record<string, string | undefined>;
    now?: Date;
    limit?: number;
  } = {},
) {
  const active = await db
    .select({ id: projects.id, bookTitle: projects.bookTitle })
    .from(projects)
    .where(eq(projects.state, "active"))
    .orderBy(desc(projects.updatedAt));

  const limit = options.limit ?? 5;
  const done: { projectId: string; bookTitle: string; outcome: CoordinatorOutcome }[] = [];
  for (const project of active) {
    if (done.length >= limit) break;
    const outcome = await runProjectCoordinator(db, provider, config, project.id, options);
    if (outcome.status !== "skipped") {
      done.push({ projectId: project.id, bookTitle: project.bookTitle, outcome });
    }
  }
  return done;
}
