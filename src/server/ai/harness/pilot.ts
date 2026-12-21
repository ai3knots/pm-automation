// Phase 2 pilot coordinators: Inbound Email + Progress using on-demand read tools,
// gated internal write tools, and the isolated Client Comms sub-agent.
import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import type { Db } from "../../../db/client";
import { clients, emails, projects, staffUsers, taskChecklists, tasks } from "../../../db/schema";
import { dateIn } from "../../../lib/dates";
import { redactText } from "../../../lib/screen";
import type { AgentServices } from "../../agent/services";
import type { Mailbox } from "../../mail";
import { businessTimeZone } from "../../time-zone";
import { isHandsOff } from "../autopilot";
import { alreadyActed } from "../policy";
import type { AiConfig, AiProvider } from "../provider";
import { draftClientEmailTool } from "./client-comms";
import { policyHooks } from "./hooks";
import { projectReadTools } from "./read-tools";
import { runHarness } from "./runner";
import type { HarnessResult } from "./types";
import { projectWriteTools } from "./write-tools";

const LOOK_BACK_HOURS = 72;
const PILOT_PROMPT_VERSION = "harness-pilot-1";

export const INBOUND_COORDINATOR_PROMPT = `You are the Book Coordinator for a publishing and ghostwriting CRM. An inbound email just arrived on a book.

How to work:
1. You start with a compact snapshot of the book (open cards, team, and triggering email ID). Use read tools (\`read_email\`, \`get_card_thread\`, \`list_files\`, \`ask_file\`, \`get_brief_answers\`, \`get_book_details\`, \`search_knowledge\`) on demand before deciding.
2. Prefer \`comment_card\` on an existing open card over \`create_card\` whenever the update belongs to existing work (cover design, editorial review, formatting, revisions, next steps). Tag relevant roles (\`owner\`, \`pm\`, \`am\`, \`members\`) and cite the \`email\` source ID in \`sources\`.
3. Only call \`create_card\` if no existing open card covers the work.
4. Use \`draft_client_email\` when the client asked a question or needs a reply. Never write client-facing prose directly; pass a brief, non-sensitive instruction and the isolated Client Comms sub-agent will draft and gate it.
5. If \`senderVerified\` is false, or the client is upset, asking for refunds/legal/cancellation/pricing/scope changes, or needs human judgment, do NOT auto-answer — note it on the relevant card (or \`escalate_to_team\`) so a person handles it.
6. Keep your final response to 1–2 concise sentences summarizing what you inspected and did.`;

export const PROGRESS_COORDINATOR_PROMPT = `You are the Book Progress Coordinator for a publishing and ghostwriting CRM. Recent activity occurred on an active book.

How to work:
1. Start from the compact snapshot and use read tools (\`get_card_thread\`, \`read_email\`, \`list_files\`, \`ask_file\`, \`get_brief_answers\`, \`get_book_details\`, \`search_knowledge\`) to inspect relevant context before acting.
2. Comment-first: when an update belongs to an existing card, use \`comment_card\` (tagging \`owner\`, \`pm\`, \`am\`, or \`members\` and attaching verified \`sources\`) instead of creating duplicate cards.
3. Use \`update_card\` only for clear stage moves (\`todo\` <-> \`in_progress\`) or date updates supported by facts.
4. Only use \`create_card\` when genuinely new follow-up work has no matching open card.
5. If nothing needs to move or be commented on, stop and summarize concisely in 1–2 sentences.`;

/** Lightweight initial snapshot (~compact index) so the agent pulls deep records on demand. */
export async function buildCompactSnapshot(db: Db, projectId: string, now = new Date()) {
  const [project] = await db
    .select({
      id: projects.id,
      bookTitle: projects.bookTitle,
      stage: projects.stage,
      state: projects.state,
      pmId: projects.pmId,
      amId: projects.amId,
      clientName: clients.name,
    })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(eq(projects.id, projectId), isNull(projects.archivedAt)));
  if (!project) return null;

  const staffRows = await db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true));
  const staffById = new Map(staffRows.map((s) => [s.id, s.name]));

  const openCards = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      stage: tasks.stage,
      clientType: tasks.clientType,
      dueDate: tasks.dueDate,
      assigneeId: tasks.assigneeId,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        isNull(tasks.archivedAt),
        inArray(tasks.stage, ["onboarded", "todo", "in_progress", "review", "revisions", "waiting", "ready", "on_hold"]),
      ),
    );

  const cardIds = openCards.map((c) => c.id);
  const checklistRows = cardIds.length
    ? await db
        .select({
          taskId: taskChecklists.taskId,
          total: sql<number>`count(*)::int`,
          done: sql<number>`count(*) filter (where ${taskChecklists.completedAt} is not null)::int`,
        })
        .from(taskChecklists)
        .where(inArray(taskChecklists.taskId, cardIds))
        .groupBy(taskChecklists.taskId)
    : [];
  const checklistMap = new Map(checklistRows.map((r) => [r.taskId, { done: r.done, total: r.total }]));

  const snapshot = {
    today: dateIn(businessTimeZone(), now),
    project: {
      id: project.id,
      bookTitle: project.bookTitle,
      stage: project.stage,
      clientName: project.clientName,
      pm: project.pmId ? staffById.get(project.pmId) ?? null : null,
      am: project.amId ? staffById.get(project.amId) ?? null : null,
    },
    openCards: openCards.map((c) => ({
      id: c.id,
      title: c.title,
      stage: c.stage,
      clientType: c.clientType,
      dueDate: c.dueDate,
      owner: staffById.get(c.assigneeId) ?? null,
      checklist: checklistMap.get(c.id) ?? { done: 0, total: 0 },
    })),
  };

  return { project, snapshot };
}

export type PilotRunOutcome =
  | { status: "skipped"; reason: string }
  | { status: "done"; result: HarnessResult }
  | { status: "failed"; error: string };

/** Runs the Phase 2 harnessed coordinator for a single inbound email. */
export async function runInboundEmailPilot(
  db: Db,
  provider: AiProvider,
  config: AiConfig,
  emailId: string,
  options: {
    mailbox?: (() => Mailbox) | null;
    services?: AgentServices;
    env?: Record<string, string | undefined>;
    now?: Date;
  } = {},
): Promise<PilotRunOutcome> {
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  const triggerKey = `harness_inbound:${emailId}`;

  const [mail] = await db.select().from(emails).where(eq(emails.id, emailId));
  if (!mail?.projectId || mail.state !== "received") {
    return { status: "skipped", reason: "not an inbound project email" };
  }
  const projectId = mail.projectId;
  if (await isHandsOff(db, projectId)) return { status: "skipped", reason: "hands_off" };
  if (await alreadyActed(db, triggerKey)) return { status: "skipped", reason: "already handled" };

  const built = await buildCompactSnapshot(db, projectId, now);
  if (!built || built.project.state !== "active") {
    return { status: "skipped", reason: "not active" };
  }

  const unverifiedSource = mail.senderVerified !== true;
  const prompt = [
    JSON.stringify(built.snapshot, null, 2),
    "",
    `TRIGGER: Inbound email arrived.`,
    `- emailId: ${mail.id}`,
    `- occurredAt: ${mail.occurredAt.toISOString()}`,
    `- senderVerified: ${String(mail.senderVerified)}`,
    `- automatic: ${String(mail.automatic)}`,
    `- subject: ${redactText(mail.subject).text}`,
    "",
    "Call `read_email` with this emailId first, then inspect any relevant card threads or files before acting.",
  ].join("\n");

  const readTools = projectReadTools({ projectId, services: options.services });
  const writeTools = projectWriteTools({
    projectId,
    pmId: built.project.pmId,
    amId: built.project.amId,
    unverifiedSource,
  });
  const commsTool = draftClientEmailTool(provider, config, {
    projectId,
    key: `reply:${mail.id}`,
    answering: {
      emailId: mail.id,
      messageId: mail.messageId,
      address: mail.address,
      senderVerified: mail.senderVerified,
      automatic: mail.automatic,
      thread: mail.inReplyTo ?? mail.messageId,
      text: redactText(mail.body ?? "").text,
      classification: {
        intent: "other",
        confidence: 0.85,
        upset: false,
      },
    },
    mailbox: options.mailbox,
    env,
    now,
  });

  try {
    const result = await runHarness(db, provider, {
      agent: "inbound_coordinator",
      projectId,
      trigger: "inbound_email",
      triggerKey,
      model: config.analysisModel,
      promptVersion: PILOT_PROMPT_VERSION,
      system: INBOUND_COORDINATOR_PROMPT,
      initialUserMessage: prompt,
      tools: [...readTools, ...writeTools, commsTool],
      hooks: policyHooks(db, { env, now }),
      maxSteps: 8,
      now,
      env,
    });
    if (result.status === "failed") {
      return { status: "failed", error: result.error ?? "Harness run failed" };
    }
    return { status: "done", result };
  } catch (err) {
    return { status: "failed", error: err instanceof Error ? err.message : String(err) };
  }
}

/** Runs the Phase 2 harnessed progress coordinator on one active book. */
export async function runProgressPilot(
  db: Db,
  provider: AiProvider,
  config: AiConfig,
  projectId: string,
  options: {
    triggerSummary?: string;
    triggerKey?: string;
    services?: AgentServices;
    env?: Record<string, string | undefined>;
    now?: Date;
  } = {},
): Promise<PilotRunOutcome> {
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  if (await isHandsOff(db, projectId)) return { status: "skipped", reason: "hands_off" };

  const built = await buildCompactSnapshot(db, projectId, now);
  if (!built || built.project.state !== "active") {
    return { status: "skipped", reason: "not active" };
  }

  const prompt = [
    JSON.stringify(built.snapshot, null, 2),
    "",
    `TRIGGER: ${options.triggerSummary ?? "Check recent project activity and update relevant card threads or stages."}`,
  ].join("\n");

  const readTools = projectReadTools({ projectId, services: options.services });
  const writeTools = projectWriteTools({
    projectId,
    pmId: built.project.pmId,
    amId: built.project.amId,
  });

  try {
    const result = await runHarness(db, provider, {
      agent: "progress_coordinator",
      projectId,
      trigger: "project_activity",
      triggerKey: options.triggerKey ?? null,
      model: config.analysisModel,
      promptVersion: PILOT_PROMPT_VERSION,
      system: PROGRESS_COORDINATOR_PROMPT,
      initialUserMessage: prompt,
      tools: [...readTools, ...writeTools],
      hooks: policyHooks(db, { env, now }),
      maxSteps: 6,
      now,
      env,
    });
    if (result.status === "failed") {
      return { status: "failed", error: result.error ?? "Harness run failed" };
    }
    return { status: "done", result };
  } catch (err) {
    return { status: "failed", error: err instanceof Error ? err.message : String(err) };
  }
}

/** Batch helper mirroring handleNewMail() for worker.ts when AI_HARNESS_PILOT=true. */
export async function pilotNewMail(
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
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - LOOK_BACK_HOURS * 3_600_000);
  const rows = await db
    .select({ id: emails.id })
    .from(emails)
    .where(and(eq(emails.state, "received"), isNotNull(emails.projectId), gte(emails.occurredAt, since)))
    .orderBy(desc(emails.occurredAt))
    .limit((options.limit ?? 5) * 3);

  const done: { emailId: string; outcome: PilotRunOutcome }[] = [];
  for (const row of rows) {
    if (done.length >= (options.limit ?? 5)) break;
    const outcome = await runInboundEmailPilot(db, provider, config, row.id, options);
    if (outcome.status !== "skipped") done.push({ emailId: row.id, outcome });
  }
  return done;
}

/** Batch helper mirroring progressChanged() for worker.ts when AI_HARNESS_PILOT=true. */
export async function pilotProgressChanged(
  db: Db,
  provider: AiProvider,
  config: AiConfig,
  options: {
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
    .orderBy(desc(projects.updatedAt))
    .limit(options.limit ?? 3);

  const done: { projectId: string; bookTitle: string; outcome: PilotRunOutcome }[] = [];
  for (const project of active) {
    const outcome = await runProgressPilot(db, provider, config, project.id, options);
    if (outcome.status !== "skipped") {
      done.push({ projectId: project.id, bookTitle: project.bookTitle, outcome });
    }
  }
  return done;
}
