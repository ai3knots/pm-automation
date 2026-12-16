// When a reading of a book failed: how long to wait before the next try, and when a person
// should hear about it. A model that is down for a minute is tried again in minutes, not an hour;
// one that keeps failing is tried less often, and a run of bad answers is put in front of people.
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { aiActions, aiRuns } from "../../db/schema";
import { logAiAction } from "./autopilot";

/** Minutes to wait after one, two, and three or more failures in a row. */
export const BACKOFF_MINUTES = [5, 15, 60] as const;

/** Bad answers in a row after which the failure is shown in the day's digest. */
export const SHAPE_ERRORS_SHOWN = 3;

/** An error that means the model answered, but not in the shape asked for. */
const isShapeError = (error: string) => /did not answer in JSON|did not match the expected shape/.test(error);

/** The failures in a row since the last run that worked, newest first. */
export async function failureStreak(db: Db, projectId: string, job: string) {
  const runs = await db
    .select({ error: aiRuns.error, at: aiRuns.createdAt })
    .from(aiRuns)
    .where(and(eq(aiRuns.projectId, projectId), eq(aiRuns.job, job)))
    .orderBy(desc(aiRuns.createdAt))
    .limit(10);
  const streak = [];
  for (const run of runs) {
    if (!run.error) break;
    streak.push({ error: run.error, at: run.at });
  }
  return streak;
}

/** Whether it is too soon to try again after these failures. */
export function tooSoon(streak: { at: Date }[], now: Date) {
  if (streak.length === 0) return false;
  const minutes = BACKOFF_MINUTES[Math.min(streak.length, BACKOFF_MINUTES.length) - 1];
  return now.getTime() - streak[0].at.getTime() < minutes * 60_000;
}

/**
 * After a failure: once the model has answered in the wrong shape several times in a row, a
 * failed action is written down (once per run of failures), so the digest's list of things to
 * look at shows it.
 */
export async function noteFailure(
  db: Db,
  input: { projectId: string; job: string; what: string; now: Date },
) {
  const streak = await failureStreak(db, input.projectId, input.job);
  const bad = streak.filter((s) => isShapeError(s.error));
  if (bad.length < SHAPE_ERRORS_SHOWN || bad.length !== streak.length) return false;
  // One note per run of failures: the run is named by when it began.
  const key = `model-failed:${input.job}:${input.projectId}:${streak[streak.length - 1].at.toISOString()}`;
  const [already] = await db.select({ id: aiActions.id }).from(aiActions).where(eq(aiActions.idempotencyKey, key)).limit(1);
  if (already) return false;
  await logAiAction(db, {
    projectId: input.projectId,
    kind: input.job,
    mode: "auto",
    decision: "failed",
    summary: `The AI could not ${input.what}: it answered in the wrong shape ${bad.length} times in a row`,
    reason: streak[0].error.slice(0, 500),
    key,
    now: input.now,
  });
  return true;
}
