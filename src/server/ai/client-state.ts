// The plan of a client's project agent, and the PM's standing instructions: read at the start
// of every run and chat turn. What the agent knows is kept apart, in memory/facts.ts.
import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { clientAgentState, clientPlanChanges, staffUsers } from "../../db/schema";
import {
  type BookLine,
  PLAN_LIMITS,
  type PlanChange,
  type PlanStep,
  type PmInstruction,
  type StepOwner,
} from "../../lib/client-agent";
import { sensitiveIn } from "../../lib/screen";
import { type PlannedQuestion, planQuestions } from "./client-questions";

export type ClientState = {
  summary: string;
  bookLines: BookLine[];
  steps: PlanStep[];
  waitingOn: string[];
  instructions: PmInstruction[];
  plannedAt: Date | null;
};

const EMPTY: ClientState = {
  summary: "",
  bookLines: [],
  steps: [],
  waitingOn: [],
  instructions: [],
  plannedAt: null,
};

export async function getClientState(db: Db, clientId: string): Promise<ClientState> {
  const [row] = await db.select().from(clientAgentState).where(eq(clientAgentState.clientId, clientId));
  return row ?? EMPTY;
}

/** Changes the state with the row held, so the agent and a person never undo each other. */
async function change<T>(
  db: Db,
  clientId: string,
  now: Date,
  run: (state: ClientState, save: (values: Partial<ClientState>) => Promise<void>, tx: Db) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    await tx.insert(clientAgentState).values({ clientId, updatedAt: now }).onConflictDoNothing();
    const [state] = await tx.select().from(clientAgentState).where(eq(clientAgentState.clientId, clientId)).for("update");
    const save = async (values: Partial<ClientState>) => {
      await tx.update(clientAgentState).set({ ...values, updatedAt: now }).where(eq(clientAgentState.clientId, clientId));
    };
    return run(state, save, tx);
  });
}

type Change = { change: PlanChange; step: Pick<PlanStep, "bookId" | "what" | "why"> };

async function record(db: Db, clientId: string, changes: Change[], byId: string | null, now: Date) {
  if (changes.length === 0) return;
  await db.insert(clientPlanChanges).values(
    changes.map(({ change, step }) => ({
      clientId,
      projectId: step.bookId,
      change,
      what: step.what,
      why: step.why ?? null,
      byId,
      createdAt: now,
    })),
  );
}

export type PlannedStep = {
  id?: string | null;
  bookId: string | null;
  what: string;
  why?: string | null;
  who: StepOwner;
  due: string | null;
  done: boolean;
};

export type PlanInput = {
  summary: string;
  bookLines: BookLine[];
  steps: PlannedStep[];
  waitingOn: string[];
  questions: PlannedQuestion[];
};

/**
 * The agent's new steps laid over what is there. A person's step stays and keeps its words,
 * whether or not the agent repeats it, and a step a person ticked off stays ticked. `readAt` is
 * when the agent read the plan: whatever a person did after that, it did not know about.
 */
export function mergeSteps(before: PlanStep[], planned: PlannedStep[], readAt: Date) {
  const changes: Change[] = [];
  const byId = new Map(planned.flatMap((s) => (s.id ? [[s.id, s] as const] : [])));
  const known = new Set(before.map((s) => s.id));
  const kept: PlanStep[] = [];
  for (const old of before) {
    const next = byId.get(old.id);
    if (!next) {
      if (old.byId || old.done) kept.push(old);
      else changes.push({ change: "dropped", step: old });
      continue;
    }
    const personsTick = old.tickedAt && (old.done || new Date(old.tickedAt) > readAt);
    const done = personsTick ? old.done : next.done;
    const step: PlanStep = old.byId
      ? { ...old, done }
      : { ...old, bookId: next.bookId, what: next.what, why: next.why ?? old.why ?? null, who: next.who, due: next.due, done };
    if (done !== old.done) changes.push({ change: done ? "done" : "reopened", step });
    else if (step.what !== old.what || step.due !== old.due || step.who !== old.who) changes.push({ change: "changed", step });
    kept.push(step);
  }
  for (const next of planned) {
    // One it finished that has since left the list is not news.
    if (next.id && known.has(next.id)) continue;
    if (next.id && next.done) continue;
    const step: PlanStep = { ...next, why: next.why ?? null, id: randomUUID().slice(0, 8) };
    kept.push(step);
    changes.push({ change: "added", step });
  }
  // People's steps are never the ones to go when the plan is full.
  const open = kept.filter((s) => !s.done);
  const room = Math.max(0, PLAN_LIMITS.steps - open.filter((s) => s.byId).length);
  const over = new Set(open.filter((s) => !s.byId).slice(room));
  for (const step of over) changes.push({ change: "dropped", step });
  const finished = new Set(kept.filter((s) => s.done).slice(-PLAN_LIMITS.finished));
  return { steps: kept.filter((s) => (s.done ? finished.has(s) : !over.has(s))), changes };
}

/** Saves the agent's plan. The PM's instructions, steps and ticks are never undone by this. */
export async function savePlan(db: Db, clientId: string, plan: PlanInput, now: Date) {
  const words = [
    plan.summary,
    ...plan.bookLines.map((b) => b.line),
    ...plan.steps.flatMap((s) => [s.what, s.why ?? ""]),
    ...plan.waitingOn,
    ...plan.questions.flatMap((q) => [q.question, q.why ?? "", ...(q.options ?? [])]),
  ];
  if (words.some((text) => sensitiveIn(text).length > 0)) {
    return { ok: false as const, error: "The plan holds private details. Write it again without them." };
  }
  return change(db, clientId, now, async (state, save, tx) => {
    const { steps, changes } = mergeSteps(state.steps, plan.steps, now);
    await save({
      summary: plan.summary.slice(0, PLAN_LIMITS.summary),
      bookLines: plan.bookLines.slice(0, PLAN_LIMITS.books),
      steps,
      waitingOn: plan.waitingOn.slice(0, PLAN_LIMITS.waiting),
      plannedAt: now,
    });
    await record(tx, clientId, changes, null, now);
    const { already } = await planQuestions(tx, clientId, plan.questions, now);
    return { ok: true as const, steps: steps.length, already };
  });
}

/** Something a person wants the agent to keep doing, or not do, for this client. */
export async function addInstruction(db: Db, clientId: string, byId: string, text: string, now: Date) {
  const clean = text.trim().slice(0, PLAN_LIMITS.instruction);
  if (!clean) return { ok: false as const, error: "There is no instruction to save" };
  if (sensitiveIn(clean).length > 0) return { ok: false as const, error: "Leave private details out of the instruction" };
  return change(db, clientId, now, async ({ instructions }, save) => {
    if (instructions.length >= PLAN_LIMITS.instructions) {
      return { ok: false as const, error: "This client already has the most instructions it can hold. Remove one first." };
    }
    const made: PmInstruction = { id: randomUUID().slice(0, 8), text: clean, byId, at: now.toISOString() };
    await save({ instructions: [...instructions, made] });
    return { ok: true as const, instruction: made };
  });
}

export async function removeInstruction(db: Db, clientId: string, id: string, now: Date) {
  return change(db, clientId, now, async ({ instructions }, save) => {
    const left = instructions.filter((i) => i.id !== id);
    if (left.length === instructions.length) return { ok: false as const, error: "That instruction is not on this client" };
    await save({ instructions: left });
    return { ok: true as const };
  });
}

/** A person ticks a step off, or opens it again. The agent does not undo it. */
export async function setStepDone(db: Db, clientId: string, byId: string, id: string, done: boolean, now: Date) {
  return change(db, clientId, now, async ({ steps }, save, tx) => {
    const step = steps.find((s) => s.id === id);
    if (!step) return { ok: false as const, error: "That step is not in the plan" };
    if (step.done === done) return { ok: true as const };
    await save({ steps: steps.map((s) => (s.id === id ? { ...s, done, tickedAt: now.toISOString() } : s)) });
    await record(tx, clientId, [{ change: done ? "done" : "reopened", step }], byId, now);
    return { ok: true as const };
  });
}

/** A person's own step. */
export async function addStep(
  db: Db,
  clientId: string,
  byId: string,
  step: Pick<PlanStep, "bookId" | "what" | "who" | "due">,
  now: Date,
) {
  if (sensitiveIn(step.what).length > 0) return { ok: false as const, error: "Leave private details out of the step" };
  return change(db, clientId, now, async ({ steps }, save, tx) => {
    if (steps.filter((s) => !s.done).length >= PLAN_LIMITS.steps) return { ok: false as const, error: "The plan is full" };
    const made: PlanStep = { ...step, what: step.what.slice(0, PLAN_LIMITS.step), id: randomUUID().slice(0, 8), done: false, byId };
    await save({ steps: [...steps, made] });
    await record(tx, clientId, [{ change: "added", step: made }], byId, now);
    return { ok: true as const, step: made };
  });
}

/** What changed in the plan lately, newest first. By null is the agent. */
export async function planChanges(db: Db, clientId: string, limit = 40) {
  const rows = await db
    .select({ row: clientPlanChanges, by: staffUsers.name })
    .from(clientPlanChanges)
    .leftJoin(staffUsers, eq(clientPlanChanges.byId, staffUsers.id))
    .where(eq(clientPlanChanges.clientId, clientId))
    .orderBy(desc(clientPlanChanges.createdAt))
    .limit(limit);
  return rows.map(({ row, by }) => ({
    at: row.createdAt.toISOString(),
    change: row.change,
    what: row.what,
    why: row.why,
    by: by ?? "the agent",
  }));
}
