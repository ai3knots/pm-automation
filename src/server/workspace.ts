// The project workspace: one client, all their books, and what their agent is doing.
import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../db/client";
import {
  agentProposals,
  agentSessions,
  aiActions,
  aiHandsOff,
  emails,
  projects,
  scheduledCalls,
  staffUsers,
} from "../db/schema";
import { FLOW_CALLS } from "../lib/agent";
import { PLAN_LIMITS } from "../lib/client-agent";
import type { StaffDto } from "../lib/domain";
import type { Actor } from "../lib/rbac";
import { isAdmin } from "../lib/roles";
import type { WorkspaceDto } from "../lib/workspace";
import { answersForClient } from "./account-team";
import { listProposals } from "./agent/proposals";
import { logAiAction } from "./ai/autopilot";
import { closeQuestion, openQuestions } from "./ai/client-questions";
import { getClientState, removeInstruction, setStepDone } from "./ai/client-state";
import { AppError } from "./errors";
import { getLead } from "./leads";
import { fileClientEmail } from "./mail";
import { confirmFact, endFact, listFacts } from "./memory/facts";
import { parse, parseId } from "./validation";

const ACTIVITY_SHOWN = 25;

const oneCall = (flow: keyof typeof FLOW_CALLS) => FLOW_CALLS[flow].replace(/s$/, "");

async function staffDto(db: Db, id: string): Promise<StaffDto> {
  const [row] = await db.select().from(staffUsers).where(eq(staffUsers.id, id));
  if (!row) throw new AppError(401, "Sign in to continue");
  return row;
}

/** Refuses anyone who may not see the client, before anything about them is read. */
async function clientBooks(db: Db, actor: Actor | StaffDto, clientId: string) {
  const id = parseId(clientId);
  await getLead(db, actor, id);
  const books = await db
    .select({ id: projects.id, bookTitle: projects.bookTitle, state: projects.state, offBy: aiHandsOff.setById })
    .from(projects)
    .leftJoin(aiHandsOff, eq(aiHandsOff.projectId, projects.id))
    .where(and(eq(projects.clientId, id), isNull(projects.archivedAt)))
    .orderBy(projects.createdAt, projects.bookTitle);
  let canManage = false;
  for (const book of books) {
    if (await answersForClient(db, actor, book.id)) {
      canManage = true;
      break;
    }
  }
  return { id, books, canManage };
}

export async function getWorkspace(db: Db, actor: Actor | StaffDto, clientId: string): Promise<WorkspaceDto> {
  const { id, books, canManage } = await clientBooks(db, actor, clientId);
  const staff = await staffDto(db, actor.id);
  const ids = books.map((b) => b.id);
  const titles = new Map(books.map((b) => [b.id, b.bookTitle]));
  const title = (projectId: string | null) => (projectId ? titles.get(projectId) ?? null : null);

  const [state, questions, facts, proposals, held, mail, actions, calls, people] = await Promise.all([
    getClientState(db, id),
    openQuestions(db, id),
    listFacts(db, id),
    ids.length
      ? listProposals(db, staff, and(inArray(agentProposals.projectId, ids), eq(agentProposals.status, "pending")))
      : [],
    ids.length
      ? db
          .select()
          .from(scheduledCalls)
          .where(and(inArray(scheduledCalls.projectId, ids), eq(scheduledCalls.state, "held")))
      : [],
    db.select().from(emails).where(eq(emails.clientId, id)).orderBy(desc(emails.occurredAt)).limit(30),
    ids.length
      ? db
          .select()
          .from(aiActions)
          .where(inArray(aiActions.projectId, ids))
          .orderBy(desc(aiActions.createdAt))
          .limit(ACTIVITY_SHOWN)
      : [],
    db
      .select()
      .from(agentSessions)
      .where(and(eq(agentSessions.clientId, id), eq(agentSessions.mode, "phone"), isNotNull(agentSessions.endedAt)))
      .orderBy(desc(agentSessions.endedAt))
      .limit(10),
    db.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const active = books.filter((b) => b.state === "active");

  const activity: WorkspaceDto["activity"] = [
    ...actions.map((a) => ({
      id: a.id,
      at: a.createdAt.toISOString(),
      kind: "agent" as const,
      text: a.decision === "dropped" && a.reason ? `${a.summary}: ${a.reason}` : a.summary,
      bookTitle: title(a.projectId),
      action: { id: a.id, undoable: !!a.undo && !a.undoneAt, undone: !!a.undoneAt },
    })),
    ...mail.map((m) => ({
      id: m.id,
      at: m.occurredAt.toISOString(),
      kind: "email" as const,
      text: `${m.state === "received" ? "From the client" : m.state === "sent" ? "Sent" : `Email ${m.state}`}: ${m.subject}`,
      bookTitle: title(m.projectId),
    })),
    ...calls.map((c) => ({
      id: c.id,
      at: c.endedAt!.toISOString(),
      kind: "call" as const,
      text: oneCall(c.flow),
      bookTitle: title(c.projectId),
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, ACTIVITY_SHOWN);

  return {
    books: books.map((b) => ({ id: b.id, bookTitle: b.bookTitle, active: b.state === "active", handsOff: !!b.offBy })),
    agent: {
      on: active.some((b) => !b.offBy),
      summary: state.summary,
      bookLines: state.bookLines,
      steps: state.steps,
      waitingOn: state.waitingOn,
      questions,
      instructions: state.instructions.map((i) => ({ id: i.id, text: i.text, at: i.at, by: names.get(i.byId) ?? "Staff" })),
      plannedAt: state.plannedAt?.toISOString() ?? null,
    },
    facts,
    canManage,
    proposals,
    heldCalls: held.map((c) => ({
      id: c.id,
      bookTitle: title(c.projectId) ?? "",
      what: oneCall(c.flow),
      reason: c.reason ?? "",
      earliestAt: c.earliestAt.toISOString(),
    })),
    unfiled: mail
      .filter((m) => m.state === "received" && !m.projectId)
      .map((m) => ({ id: m.id, subject: m.subject, occurredAt: m.occurredAt.toISOString() })),
    activity,
  };
}

const workspaceChange = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("agent"), on: z.boolean() }),
  z.strictObject({ action: z.literal("step"), stepId: z.string().max(20), done: z.boolean() }),
  z.strictObject({ action: z.literal("forget"), instructionId: z.string().max(20) }),
  z.strictObject({ action: z.literal("confirm_fact"), factId: z.uuid() }),
  z.strictObject({ action: z.literal("remove_fact"), factId: z.uuid() }),
  z.strictObject({ action: z.literal("answer"), questionId: z.uuid(), answer: z.string().max(PLAN_LIMITS.answer).nullable() }),
  z.strictObject({ action: z.literal("file_email"), emailId: z.uuid(), bookId: z.uuid() }),
]);

/** What the PM does beside the chat. Only the client's PM or AM, or an admin. */
export async function changeWorkspace(db: Db, actor: Actor | StaffDto, clientId: string, input: unknown) {
  const change = parse(workspaceChange, input);
  const { id, books, canManage } = await clientBooks(db, actor, clientId);
  if (!canManage) throw new AppError(403, "Only the client’s PM or AM, or an admin, can do that");
  const staff = await staffDto(db, actor.id);
  const now = new Date();

  if (change.action === "step" || change.action === "forget") {
    const done =
      change.action === "step"
        ? await setStepDone(db, id, staff.id, change.stepId, change.done, now)
        : await removeInstruction(db, id, change.instructionId, now);
    if (!done.ok) throw new AppError(404, done.error);
    return;
  }
  if (change.action === "answer") {
    const done = await closeQuestion(db, id, change.questionId, { staffId: staff.id, answer: change.answer }, now);
    if (!done.ok) throw new AppError(400, done.error);
    return;
  }
  if (change.action === "confirm_fact" || change.action === "remove_fact") {
    const done =
      change.action === "confirm_fact"
        ? await confirmFact(db, id, change.factId, staff.id, now)
        : await endFact(db, id, change.factId, { staffId: staff.id, reason: "Removed by a person" }, now);
    if (!done.ok) throw new AppError(404, done.error);
    return;
  }
  if (change.action === "file_email") {
    if (!books.some((b) => b.id === change.bookId)) throw new AppError(404, "That book is not this client’s");
    if (!(await answersForClient(db, actor, change.bookId))) {
      throw new AppError(403, "Only that book’s PM or AM, or an admin, can file email on it");
    }
    await fileClientEmail(db, { emailId: change.emailId, projectId: change.bookId, by: staff.name, now });
    return;
  }

  // The agent's switch is each book's "hands off". An admin's is left for an admin to undo.
  const admin = isAdmin(staff.role);
  const active = books.filter((b) => b.state === "active");
  const changing = active.filter((b) => (change.on ? !!b.offBy : !b.offBy));
  if (change.on && !admin) {
    const setters = changing.map((b) => b.offBy!);
    const theirs = await db
      .select({ id: staffUsers.id, role: staffUsers.role })
      .from(staffUsers)
      .where(inArray(staffUsers.id, setters.length ? setters : [actor.id]));
    if (theirs.some((s) => isAdmin(s.role))) {
      throw new AppError(403, "An admin switched the AI off for this client, so only an admin can switch it on");
    }
  }
  await db.transaction(async (tx) => {
    for (const book of changing) {
      if (change.on) await tx.delete(aiHandsOff).where(eq(aiHandsOff.projectId, book.id));
      else await tx.insert(aiHandsOff).values({ projectId: book.id, setById: actor.id }).onConflictDoNothing();
      await logAiAction(tx, {
        projectId: book.id,
        kind: "settings",
        mode: change.on ? "auto" : "off",
        decision: "executed",
        summary: `${book.bookTitle} ${change.on ? "handed back to the AI" : "marked AI hands off"} by ${staff.name}`,
      });
    }
  });
}
