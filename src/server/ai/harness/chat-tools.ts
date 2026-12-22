// What the project chat can do for the person typing. Internal work happens at once, in
// their name and with their permissions. Whatever reaches the client, or closes a piece of
// work, is only prepared and waits for them to confirm it.
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../../db/client";
import { clients, emails, projects, scheduledCalls, staffUsers, tasks } from "../../../db/schema";
import { FLOW_CALLS } from "../../../lib/agent";
import { fence } from "../../../lib/ai-fence";
import { PLAN_LIMITS, STEP_OWNERS } from "../../../lib/client-agent";
import { FACT_LIMITS, type FactSource } from "../../../lib/client-facts";
import { textComment } from "../../../lib/comment-doc";
import { dateIn, formatDate } from "../../../lib/dates";
import type { StaffDto } from "../../../lib/domain";
import { sensitiveIn } from "../../../lib/screen";
import { TASK_PRIORITIES, TASK_STAGE_LABELS, TASK_STAGES, type TaskStage } from "../../../lib/task-board";
import { answersForClient } from "../../account-team";
import { addSystemProposal } from "../../agent/proposals";
import { addComment } from "../../comments";
import { AppError } from "../../errors";
import { createLeadNote } from "../../leads";
import { fileClientEmail } from "../../mail";
import { confirmFact, endFact, factInput, pastFacts, rememberFacts, resolveSource } from "../../memory/facts";
import { nextBusinessDayWindow } from "../../scheduled-calls";
import { createTask, updateTask } from "../../tasks";
import { businessTimeZone } from "../../time-zone";
import { logInteraction } from "../../timeline";
import { queueEmail } from "../actions";
import { closeQuestion } from "../client-questions";
import { addInstruction, addStep, planChanges, setStepDone } from "../client-state";
import { defineTool, type HarnessToolContext, type ToolExecutionResult } from "./types";

/** Stages a person confirms before they are set from the chat. */
const CONFIRMED_STAGES: readonly TaskStage[] = ["completed", "published", "cancelled", "on_hold"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = z.string().regex(UUID, "Must be an id");
const date = z.iso.date();

/** A refusal from the CRM's own rules is told to the model, which tells the person. */
async function attempt(run: () => Promise<ToolExecutionResult>): Promise<ToolExecutionResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError) return { ok: false, error: error.message };
    throw error;
  }
}

const did = (done: string, extra: Record<string, unknown> = {}): ToolExecutionResult => ({
  ok: true,
  verdict: "execute",
  output: { done, ...extra },
});

const waits = (done: string, extra: Record<string, unknown>): ToolExecutionResult => ({
  ok: true,
  verdict: "queue",
  output: { done, note: "Waiting for the person to confirm. It has not happened yet.", ...extra },
});

export function chatActionTools(options: {
  staff: StaffDto;
  clientId: string;
  threadId: string;
  env?: Record<string, string | undefined>;
}) {
  const { staff, clientId, threadId } = options;

  async function book(db: Db, bookId: string) {
    const [found] = await db
      .select({ id: projects.id, title: projects.bookTitle })
      .from(projects)
      .where(and(eq(projects.id, bookId), eq(projects.clientId, clientId)));
    if (!found) throw new AppError(404, "That is not one of this client’s books");
    return found;
  }

  async function card(db: Db, cardId: string) {
    const [found] = await db
      .select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId, stage: tasks.stage })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(eq(tasks.id, cardId), eq(projects.clientId, clientId), isNull(tasks.archivedAt)));
    if (!found) throw new AppError(404, "That card is not on one of this client’s books");
    return { ...found, projectId: found.projectId! };
  }

  /** What has no permission check of its own is for the book's PM or AM, or an admin. */
  async function mine(db: Db, bookId: string) {
    const found = await book(db, bookId);
    if (!(await answersForClient(db, staff, found.id))) {
      throw new AppError(403, "Only the book’s PM or AM, or an admin, can do that");
    }
    return found;
  }

  async function anyOfMine(db: Db) {
    const books = await db.select({ id: projects.id }).from(projects).where(eq(projects.clientId, clientId));
    for (const b of books) if (await answersForClient(db, staff, b.id)) return;
    throw new AppError(403, "Only the client’s PM or AM, or an admin, can change the agent’s plan");
  }

  const write = <S extends z.ZodType>(
    name: string,
    description: string,
    schema: S,
    run: (ctx: HarnessToolContext, args: z.infer<S>) => Promise<ToolExecutionResult>,
  ) => defineTool({ name, description, access: "write", schema, execute: (ctx, args) => attempt(() => run(ctx, args)) });

  const listPeople = defineTool({
    name: "list_people",
    description: "Staff who can own a card or be mentioned in a comment, with their ids and roles.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const people = await ctx.db
        .select({ id: staffUsers.id, name: staffUsers.name, role: staffUsers.role, department: staffUsers.department })
        .from(staffUsers)
        .where(eq(staffUsers.isActive, true));
      return { ok: true, output: { people } };
    },
  });

  const comment = write(
    "comment_card",
    "Post a comment on a card in the person's name. Mentioned people are notified.",
    z.strictObject({ cardId: id, message: z.string().min(1).max(1200), mentionIds: z.array(id).max(5).optional() }),
    async (ctx, args) => {
      const found = await card(ctx.db, args.cardId);
      if (sensitiveIn(args.message).length > 0) return { ok: false, error: "Leave private details out of the comment" };
      const people = args.mentionIds?.length
        ? await ctx.db
            .select({ id: staffUsers.id, name: staffUsers.name })
            .from(staffUsers)
            .where(and(inArray(staffUsers.id, args.mentionIds), eq(staffUsers.isActive, true)))
        : [];
      const mentions = people.flatMap((p) => [
        { type: "mention" as const, attrs: { id: p.id, label: p.name } },
        { type: "text" as const, text: " " },
      ]);
      await addComment(ctx.db, staff, found.id, {
        body: textComment([...mentions, { type: "text", text: args.message }]),
      });
      return did(`Commented on “${found.title}”`);
    },
  );

  const create = write(
    "create_card",
    "Add a card to one book. Only when no open card covers the work.",
    z.strictObject({
      bookId: id,
      title: z.string().min(1).max(120),
      description: z.string().max(600).optional(),
      priority: z.enum(TASK_PRIORITIES).optional(),
      ownerId: id.optional(),
      dueDate: date.optional(),
    }),
    async (ctx, { bookId, priority, ...values }) => {
      const found = await book(ctx.db, bookId);
      await createTask(ctx.db, staff, found.id, { ...values, priority: priority ?? "medium", estimatedHours: 1 });
      return did(`Added the card “${values.title}” to ${found.title}`);
    },
  );

  const update = write(
    "update_card",
    "Change a card's stage, owner, dates or priority. Completed, Published, On hold and Cancelled wait for the person to confirm.",
    z.strictObject({
      cardId: id,
      stage: z.enum(TASK_STAGES).optional(),
      ownerId: id.optional(),
      startDate: date.nullable().optional(),
      dueDate: date.nullable().optional(),
      priority: z.enum(TASK_PRIORITIES).optional(),
    }),
    async (ctx, { cardId, stage, ...rest }) => {
      const found = await card(ctx.db, cardId);
      const confirm = stage !== undefined && stage !== found.stage && CONFIRMED_STAGES.includes(stage);
      const now = { ...rest, ...(stage && !confirm ? { stage } : {}) };
      const changed = Object.values(now).some((v) => v !== undefined);
      if (!changed && !confirm) return { ok: false, error: "There is nothing to change" };
      if (changed) await updateTask(ctx.db, staff, found.id, now);
      const label = stage ? TASK_STAGE_LABELS[stage] : null;
      if (confirm) {
        await mine(ctx.db, found.projectId);
        const proposalId = await addSystemProposal(
          ctx.db,
          found.projectId,
          {
            kind: "card_change",
            taskId: found.id,
            work: found.title,
            changes: { stage },
            reason: `Asked for in the project chat by ${staff.name}`,
            evidence: [],
          },
          ctx.now,
          { key: `chat:${found.id}:${stage}:${ctx.runId}` },
        );
        return waits(`Ready to move “${found.title}” to ${label}`, { proposalId });
      }
      return did(label ? `Moved “${found.title}” to ${label}` : `Updated “${found.title}”`);
    },
  );

  const file = write(
    "file_email",
    "Put one of this client's emails that is on no book onto a book.",
    z.strictObject({ emailId: id, bookId: id }),
    async (ctx, args) => {
      const found = await mine(ctx.db, args.bookId);
      const [mail] = await ctx.db
        .select({ clientId: emails.clientId })
        .from(emails)
        .where(eq(emails.id, args.emailId));
      if (mail?.clientId !== clientId) return { ok: false, error: "That is not one of this client’s emails" };
      await fileClientEmail(ctx.db, { emailId: args.emailId, projectId: found.id, by: staff.name, now: ctx.now });
      return did(`Put the email on ${found.title}`);
    },
  );

  const remember = write(
    "remember_instruction",
    "Save a standing instruction for the project agent about this client, in the person's words.",
    z.strictObject({ instruction: z.string().min(1).max(PLAN_LIMITS.instruction) }),
    async (ctx, args) => {
      await anyOfMine(ctx.db);
      const saved = await addInstruction(ctx.db, clientId, staff.id, args.instruction, ctx.now);
      return saved.ok ? did(`Will remember: ${saved.instruction.text}`) : { ok: false, error: saved.error };
    },
  );

  const newStep = write(
    "add_step",
    "Add a next step to the agent's plan for this client.",
    z.strictObject({
      what: z.string().min(1).max(PLAN_LIMITS.step),
      who: z.enum(STEP_OWNERS),
      bookId: id.nullable(),
      due: date.nullable(),
    }),
    async (ctx, args) => {
      await anyOfMine(ctx.db);
      if (args.bookId) await book(ctx.db, args.bookId);
      const added = await addStep(ctx.db, clientId, staff.id, args, ctx.now);
      return added.ok ? did(`Added a next step: ${added.step.what}`) : { ok: false, error: added.error };
    },
  );

  const markStep = write(
    "mark_step",
    "Mark a step in the plan done, or open again.",
    z.strictObject({ stepId: z.string().min(1).max(20), done: z.boolean() }),
    async (ctx, args) => {
      await anyOfMine(ctx.db);
      const marked = await setStepDone(ctx.db, clientId, staff.id, args.stepId, args.done, ctx.now);
      return marked.ok ? did(args.done ? "Marked a step done" : "Opened a step again") : { ok: false, error: marked.error };
    },
  );

  const log = write(
    "log_interaction",
    "Log a call, meeting, email or message the person had with the client, in their name. Use their own words, tidied. Returns the noteId.",
    z.strictObject({
      bookId: id.nullable(),
      kind: z.enum(["call", "email", "message", "note"]),
      summary: z.string().min(1).max(2000),
      happenedOn: date.nullable().optional(),
    }),
    async (ctx, args) => {
      if (sensitiveIn(args.summary).length > 0) return { ok: false, error: "Leave private details out of the log" };
      if (!args.bookId) {
        await anyOfMine(ctx.db);
        const channel = args.kind === "message" ? "note" : args.kind;
        const note = await createLeadNote(ctx.db, staff, clientId, { body: args.summary, channel });
        return did("Logged it on the client", { noteId: note.id });
      }
      const found = await mine(ctx.db, args.bookId);
      const today = dateIn(businessTimeZone(), ctx.now);
      const earlier = args.happenedOn && args.happenedOn < today ? `${args.happenedOn}T12:00:00Z` : undefined;
      const entry = await logInteraction(ctx.db, staff, found.id, {
        kind: args.kind,
        summary: args.summary,
        ...(earlier ? { occurredAt: earlier } : {}),
      });
      return did(`Logged the ${args.kind} on ${found.title}`, { noteId: entry.id });
    },
  );

  const rememberFactsTool = write(
    "remember_facts",
    "Keep facts about this client. With the noteId of something they logged, the facts wait for them to confirm. Without one, the person said it to you outright, so it counts as confirmed.",
    z.strictObject({ noteId: id.nullable(), facts: z.array(factInput).min(1).max(FACT_LIMITS.atOnce) }),
    async (ctx, args) => {
      await anyOfMine(ctx.db);
      let source: FactSource = {
        kind: "chat",
        id: threadId,
        label: `${staff.name} in the chat, ${formatDate(dateIn(businessTimeZone(), ctx.now))}`,
      };
      if (args.noteId) {
        const found = await resolveSource(ctx.db, clientId, { kind: "team_note", id: args.noteId });
        if (!found.ok) return found;
        source = found.source;
      }
      const kept = await rememberFacts(
        ctx.db,
        clientId,
        args.facts.map((fact) => ({ fact, source })),
        { staffId: staff.id, confirmed: !args.noteId },
        ctx.now,
      );
      const saved = kept.filter((k) => k.ok);
      const problems = kept.flatMap((k) => (k.ok ? [] : [`${k.text}: ${k.error}`]));
      if (saved.length === 0) return { ok: false, error: problems.join("; ") };
      return did(`${args.noteId ? "Noted, for you to check" : "Will remember"}: ${saved.map((s) => s.text).join(" ")}`, {
        factIds: saved.map((s) => s.id),
        notKept: problems,
      });
    },
  );

  const confirmFacts = write(
    "confirm_facts",
    "Confirm facts the agent noted, once the person has said they are right.",
    z.strictObject({ factIds: z.array(id).min(1).max(20) }),
    async (ctx, args) => {
      await anyOfMine(ctx.db);
      const done = [];
      for (const factId of args.factIds) {
        const one = await confirmFact(ctx.db, clientId, factId, staff.id, ctx.now);
        if (one.ok) done.push(one.text);
      }
      return done.length > 0 ? did(`Confirmed: ${done.join(" ")}`) : { ok: false, error: "Those facts were not found" };
    },
  );

  const endFactTool = write(
    "end_fact",
    "End a fact that is wrong or no longer holds. To put another in its place, use remember_facts with replaces.",
    z.strictObject({ factId: id, reason: z.string().min(1).max(200) }),
    async (ctx, args) => {
      await anyOfMine(ctx.db);
      const ended = await endFact(ctx.db, clientId, args.factId, { staffId: staff.id, reason: args.reason }, ctx.now);
      return ended.ok ? did(`No longer holds: ${ended.text}`) : { ok: false, error: ended.error };
    },
  );

  const answerQuestion = write(
    "answer_question",
    "Answer one of the agent's open questions with what the person said. A null answer means it is not needed.",
    z.strictObject({ questionId: id, answer: z.string().min(1).max(PLAN_LIMITS.answer).nullable() }),
    async (ctx, args) => {
      await anyOfMine(ctx.db);
      const closed = await closeQuestion(ctx.db, clientId, args.questionId, { staffId: staff.id, answer: args.answer }, ctx.now);
      return closed.ok
        ? did(args.answer ? `Answered: ${closed.question}` : `Not needed: ${closed.question}`)
        : { ok: false, error: closed.error };
    },
  );

  const memoryHistory = defineTool({
    name: "get_memory_history",
    description: "What the agent used to know and what took its place, and how its plan has changed, newest first.",
    access: "read",
    schema: z.strictObject({}),
    async execute(ctx) {
      const [past, changes] = await Promise.all([pastFacts(ctx.db, clientId), planChanges(ctx.db, clientId)]);
      return { ok: true, output: { history: fence("The agent's memory and plan:", { pastFacts: past, planChanges: changes }) } };
    },
  });

  const email = write(
    "propose_email",
    "Prepare an email to this client. It is shown to the person, who confirms before it is sent. Write it in plain words a client can read; no internal notes.",
    z.strictObject({ bookId: id, subject: z.string().min(1).max(160), body: z.string().min(1).max(1500) }),
    async (ctx, args) => {
      const found = await mine(ctx.db, args.bookId);
      if (sensitiveIn(`${args.subject}\n${args.body}`).length > 0) {
        return { ok: false, error: "Leave private details out of the email" };
      }
      const [client] = await ctx.db.select({ email: clients.email }).from(clients).where(eq(clients.id, clientId));
      if (!client?.email) return { ok: false, error: "This client has no email address on record" };
      const proposalId = await queueEmail(ctx.db, {
        projectId: found.id,
        to: client.email,
        subject: args.subject,
        body: args.body,
        intent: "nudge",
        rationale: `Written in the project chat for ${staff.name}`,
        reasons: ["written in the project chat, for you to confirm"],
        mode: "suggest",
        key: `chat:${ctx.runId}:${ctx.stepIndex}`,
        now: ctx.now,
        env: ctx.env,
      });
      return waits(`Email “${args.subject}” is ready to send to ${client.email}`, { proposalId });
    },
  );

  const call = write(
    "propose_call",
    "Prepare a call from June about one book. It is held until the person confirms.",
    z.strictObject({ bookId: id, flow: z.enum(["welcome_call", "brief_gathering", "status_update"]) }),
    async (ctx, args) => {
      const found = await mine(ctx.db, args.bookId);
      const [client] = await ctx.db.select({ zone: clients.timeZone }).from(clients).where(eq(clients.id, clientId));
      const window = nextBusinessDayWindow(ctx.now, client?.zone || businessTimeZone(), ctx.env);
      if (!window) return { ok: false, error: "No call hours are coming up" };
      const [made] = await ctx.db
        .insert(scheduledCalls)
        .values({
          projectId: found.id,
          flow: args.flow,
          state: "held",
          earliestAt: window.earliestAt,
          latestAt: window.latestAt,
          reason: `Asked for in the project chat by ${staff.name}`,
          createdAt: ctx.now,
        })
        .onConflictDoNothing()
        .returning({ id: scheduledCalls.id });
      if (!made) return { ok: false, error: "A call of this kind is already waiting for this book" };
      return waits(`${FLOW_CALLS[args.flow].replace(/s$/, "")} for ${found.title} is held until you confirm`, { callId: made.id });
    },
  );

  return [
    listPeople,
    comment,
    create,
    update,
    file,
    log,
    rememberFactsTool,
    confirmFacts,
    endFactTool,
    answerQuestion,
    memoryHistory,
    remember,
    newStep,
    markStep,
    email,
    call,
  ];
}
