// What the project agent asks the PM. A question stays until a person answers it or says it is
// not needed, or the agent no longer needs it. One a person has dealt with is not asked again.
import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { clientQuestions, staffUsers } from "../../db/schema";
import { PLAN_LIMITS, type QuestionDto } from "../../lib/client-agent";
import { sensitiveIn } from "../../lib/screen";

export type PlannedQuestion = {
  id?: string | null;
  bookId: string | null;
  question: string;
  why?: string | null;
  options?: string[];
};

/** How long a question a person dealt with is not asked again. After that the answer may be old. */
const SETTLED_DAYS = 30;

const SMALL_WORDS = new Set(
  "a an and any are as at be by can could did do does for from has have he her him his i if in is it its of on or our she should that the their them they this to us was we were what when where which who will with would you your client".split(" "),
);
const wordsOf = (text: string) =>
  new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !SMALL_WORDS.has(w)));

/** Nearly the same words, leaving out the small ones: "a matte cover?" is not "a gloss cover?". */
function sameQuestion(a: string, b: string) {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  const all = x.size + y.size - shared;
  return all === 0 ? a.trim() === b.trim() : shared / all >= 0.75;
}

const open = (clientId: string) => and(eq(clientQuestions.clientId, clientId), isNull(clientQuestions.closedAt));

export async function openQuestions(db: Db, clientId: string): Promise<QuestionDto[]> {
  const rows = await db
    .select()
    .from(clientQuestions)
    .where(open(clientId))
    .orderBy(clientQuestions.createdAt, clientQuestions.id);
  return rows.map((q) => ({
    id: q.id,
    bookId: q.projectId,
    question: q.question,
    why: q.why,
    options: q.options,
    askedAt: q.createdAt.toISOString(),
  }));
}

/** What people did with the agent's questions, newest first. */
export async function closedQuestions(db: Db, clientId: string, limit = 12) {
  const rows = await db
    .select({ q: clientQuestions, by: staffUsers.name })
    .from(clientQuestions)
    .innerJoin(staffUsers, eq(clientQuestions.closedById, staffUsers.id))
    .where(and(eq(clientQuestions.clientId, clientId), isNotNull(clientQuestions.closedAt)))
    .orderBy(desc(clientQuestions.closedAt))
    .limit(limit);
  return rows.map(({ q, by }) => ({
    id: q.id,
    bookId: q.projectId,
    question: q.question,
    /** Null: the person said it is not needed. */
    answer: q.answer,
    by,
    at: q.closedAt!,
  }));
}

/**
 * The agent's questions as it now has them. An open one it leaves out is taken back. Returns
 * what a person already dealt with, so the agent hears why it was not asked.
 */
export async function planQuestions(db: Db, clientId: string, planned: PlannedQuestion[], now: Date) {
  const all = await db.select().from(clientQuestions).where(eq(clientQuestions.clientId, clientId));
  const waiting = all.filter((q) => !q.closedAt);
  const recently = new Date(now.getTime() - SETTLED_DAYS * 86_400_000);
  const settled = all.filter((q) => q.closedById && q.closedAt && q.closedAt > recently);
  const keep = new Set<string>();
  const already: string[] = [];
  const fresh: PlannedQuestion[] = [];
  for (const next of planned) {
    const same = (q: { id: string; projectId: string | null; question: string }) =>
      q.id === next.id || (q.projectId === next.bookId && sameQuestion(q.question, next.question));
    const asked = waiting.find(same);
    const done = settled.find(same);
    if (asked) keep.add(asked.id);
    else if (done) already.push(`${next.question} (${done.answer ? `answered: ${done.answer}` : "a person said it is not needed"})`);
    else if (!fresh.some((f) => f.bookId === next.bookId && sameQuestion(f.question, next.question))) fresh.push(next);
  }
  const taken = waiting.filter((q) => !keep.has(q.id)).map((q) => q.id);
  if (taken.length > 0) {
    await db
      .update(clientQuestions)
      .set({ outcome: "withdrawn", closedAt: now, updatedAt: now })
      .where(and(inArray(clientQuestions.id, taken), isNull(clientQuestions.closedAt)));
  }
  const asking = fresh.slice(0, Math.max(0, PLAN_LIMITS.questions - keep.size));
  if (asking.length > 0) {
    await db.insert(clientQuestions).values(
      asking.map((q, i) => ({
        clientId,
        projectId: q.bookId,
        question: q.question,
        why: q.why ?? null,
        options: q.options ?? [],
        // A moment apart, so they are shown in the order they were asked.
        createdAt: new Date(now.getTime() + i),
        updatedAt: now,
      })),
    );
  }
  return { already };
}

/** A person answers, or says it is not needed (a null answer). */
export async function closeQuestion(
  db: Db,
  clientId: string,
  questionId: string,
  by: { staffId: string; answer: string | null },
  now: Date,
) {
  const answer = by.answer?.trim() || null;
  if (by.answer !== null && !answer) return { ok: false as const, error: "Write an answer first" };
  if (answer && sensitiveIn(answer).length > 0) return { ok: false as const, error: "Leave private details out of the answer" };
  const [closed] = await db
    .update(clientQuestions)
    .set({
      outcome: answer ? "answered" : "dismissed",
      answer: answer?.slice(0, PLAN_LIMITS.answer) ?? null,
      closedById: by.staffId,
      closedAt: now,
      updatedAt: now,
    })
    .where(and(open(clientId), eq(clientQuestions.id, questionId)))
    .returning();
  return closed
    ? { ok: true as const, question: closed.question }
    : { ok: false as const, error: "That question is no longer open" };
}
