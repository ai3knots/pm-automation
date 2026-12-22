// The memory of a client's project agent: read at the start of every run and chat turn.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { clientAgentState } from "../../db/schema";
import { type BookLine, PLAN_LIMITS, type PlanStep, type PmInstruction } from "../../lib/client-agent";
import { sensitiveIn } from "../../lib/screen";

export type ClientState = {
  summary: string;
  bookLines: BookLine[];
  steps: PlanStep[];
  waitingOn: string[];
  questions: string[];
  instructions: PmInstruction[];
  plannedAt: Date | null;
};

const EMPTY: ClientState = {
  summary: "",
  bookLines: [],
  steps: [],
  waitingOn: [],
  questions: [],
  instructions: [],
  plannedAt: null,
};

export async function getClientState(db: Db, clientId: string): Promise<ClientState> {
  const [row] = await db.select().from(clientAgentState).where(eq(clientAgentState.clientId, clientId));
  return row ?? EMPTY;
}

export type PlanInput = {
  summary: string;
  bookLines: BookLine[];
  steps: (Omit<PlanStep, "id"> & { id?: string | null })[];
  waitingOn: string[];
  questions: string[];
};

const upsert = (db: Db, clientId: string, values: Partial<typeof clientAgentState.$inferInsert>, now: Date) =>
  db
    .insert(clientAgentState)
    .values({ clientId, ...values, updatedAt: now })
    .onConflictDoUpdate({ target: clientAgentState.clientId, set: { ...values, updatedAt: now } });

/** Replaces the plan. The PM's instructions are never touched by this. */
export async function savePlan(db: Db, clientId: string, plan: PlanInput, now: Date) {
  const words = [
    plan.summary,
    ...plan.bookLines.map((b) => b.line),
    ...plan.steps.map((s) => s.what),
    ...plan.waitingOn,
    ...plan.questions,
  ];
  if (words.some((text) => sensitiveIn(text).length > 0)) {
    return { ok: false as const, error: "The plan holds private details. Write it again without them." };
  }
  const steps = plan.steps
    .slice(0, PLAN_LIMITS.steps)
    .map((s) => ({ ...s, id: s.id || randomUUID().slice(0, 8) }));
  await upsert(
    db,
    clientId,
    {
      summary: plan.summary.slice(0, PLAN_LIMITS.summary),
      bookLines: plan.bookLines.slice(0, PLAN_LIMITS.books),
      steps,
      waitingOn: plan.waitingOn.slice(0, PLAN_LIMITS.waiting),
      questions: plan.questions.slice(0, PLAN_LIMITS.questions),
      plannedAt: now,
    },
    now,
  );
  return { ok: true as const, steps: steps.length };
}

/** Something a person wants the agent to keep doing, or not do, for this client. */
export async function addInstruction(db: Db, clientId: string, byId: string, text: string, now: Date) {
  const clean = text.trim().slice(0, PLAN_LIMITS.instruction);
  if (!clean) return { ok: false as const, error: "There is no instruction to save" };
  if (sensitiveIn(clean).length > 0) return { ok: false as const, error: "Leave private details out of the instruction" };
  const { instructions } = await getClientState(db, clientId);
  if (instructions.length >= PLAN_LIMITS.instructions) {
    return { ok: false as const, error: "This client already has the most instructions it can hold. Remove one first." };
  }
  const made: PmInstruction = { id: randomUUID().slice(0, 8), text: clean, byId, at: now.toISOString() };
  await upsert(db, clientId, { instructions: [...instructions, made] }, now);
  return { ok: true as const, instruction: made };
}

export async function removeInstruction(db: Db, clientId: string, id: string, now: Date) {
  const { instructions } = await getClientState(db, clientId);
  const left = instructions.filter((i) => i.id !== id);
  if (left.length === instructions.length) return { ok: false as const, error: "That instruction is not on this client" };
  await upsert(db, clientId, { instructions: left }, now);
  return { ok: true as const };
}

/** A person ticks a step off, or adds one of their own. */
export async function setStepDone(db: Db, clientId: string, id: string, done: boolean, now: Date) {
  const { steps } = await getClientState(db, clientId);
  if (!steps.some((s) => s.id === id)) return { ok: false as const, error: "That step is not in the plan" };
  await upsert(db, clientId, { steps: steps.map((s) => (s.id === id ? { ...s, done } : s)) }, now);
  return { ok: true as const };
}

export async function addStep(db: Db, clientId: string, step: Omit<PlanStep, "id" | "done">, now: Date) {
  if (sensitiveIn(step.what).length > 0) return { ok: false as const, error: "Leave private details out of the step" };
  const { steps } = await getClientState(db, clientId);
  if (steps.filter((s) => !s.done).length >= PLAN_LIMITS.steps) return { ok: false as const, error: "The plan is full" };
  const made: PlanStep = { ...step, what: step.what.slice(0, PLAN_LIMITS.step), id: randomUUID().slice(0, 8), done: false };
  // Finished steps make room first.
  const kept = steps.length >= PLAN_LIMITS.steps ? steps.filter((s) => !s.done) : steps;
  await upsert(db, clientId, { steps: [...kept, made] }, now);
  return { ok: true as const, step: made };
}
