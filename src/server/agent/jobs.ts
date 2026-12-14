// Work a call needs that is too slow for a caller to wait through in silence: reading a
// file, comparing two, looking a book up online. A tool starts the job and waits a few
// seconds. If it is done by then, the answer comes straight back; if not, the call gets
// a job ID to check on later while the conversation carries on.
//
// Jobs run in the process that took the call. The worker picks up any that a stopped
// process left behind, and gives up on any that waited too long to be of use.
import { and, count, eq, inArray, lt, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentJobs } from "../../db/schema";
import { JOB_RULES, type JobKind, type JobState } from "../../lib/june";
import { AppError } from "../errors";
import { parseId } from "../validation";
import { JOB_RUNNERS, type JobRow, type JobRunner } from "./job-runners";
import type { AgentServices } from "./services";

export type JobView = {
  jobId: string;
  state: JobState;
  result?: Record<string, unknown>;
  error?: string;
  /** For work still going: what to do meanwhile. */
  meanwhile?: string;
};

export const NOT_FINISHED =
  "Still working on it. Carry on the conversation and check this job again in a little while";
const FAILED = "That could not be finished";

export function viewJob(job: JobRow): JobView {
  const going = job.state === "queued" || job.state === "running";
  return {
    jobId: job.id,
    state: job.state,
    ...(job.state === "done" && job.result ? { result: job.result } : {}),
    ...(job.state === "failed" || job.state === "expired" ? { error: job.error ?? FAILED } : {}),
    ...(going ? { meanwhile: NOT_FINISHED } : {}),
  };
}

type NewJob = {
  sessionId: string | null;
  clientId: string;
  kind: JobKind;
  input: Record<string, unknown>;
};

/** Writes the job where everyone can see it at once, outside any transaction the call is in. */
export async function queueJob(root: Db, values: NewJob, now = new Date()) {
  if (values.sessionId) {
    const [{ made }] = await root
      .select({ made: count() })
      .from(agentJobs)
      .where(eq(agentJobs.sessionId, values.sessionId));
    if (made >= JOB_RULES.perSession) throw new AppError(409, "This call has started as much background work as it may");
  }
  const [job] = await root
    .insert(agentJobs)
    .values({ ...values, createdAt: now, updatedAt: now })
    .returning();
  return job;
}

/** Starts the job and waits up to `waitMs` for it. */
export async function startJob(
  root: Db,
  services: AgentServices,
  values: NewJob,
  { now = new Date(), waitMs = JOB_RULES.waitMs, runners = JOB_RUNNERS }: StartOptions = {},
): Promise<JobView> {
  const job = await queueJob(root, values, now);
  const work = runJob(root, services, job.id, { runners });
  services.keepAlive(work);
  await within(work, waitMs);
  return viewJob(await getJob(root, job.id));
}

type StartOptions = { now?: Date; waitMs?: number; runners?: Partial<Record<JobKind, JobRunner>> };

async function within(work: Promise<unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work,
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

export async function getJob(db: Db, jobId: string) {
  const [job] = await db.select().from(agentJobs).where(eq(agentJobs.id, jobId));
  if (!job) throw new AppError(404, "There is no such job");
  return job;
}

/**
 * Runs a queued job, if nobody else has started it. Never throws: whatever goes wrong
 * is written on the job.
 */
export async function runJob(
  db: Db,
  services: AgentServices,
  jobId: string,
  { runners = JOB_RUNNERS }: { runners?: Partial<Record<JobKind, JobRunner>> } = {},
) {
  const startedAt = new Date();
  // Taking it this way means only one process ever runs a job.
  const [job] = await db
    .update(agentJobs)
    .set({ state: "running", startedAt, attempts: sql`${agentJobs.attempts} + 1`, updatedAt: startedAt })
    .where(and(eq(agentJobs.id, jobId), eq(agentJobs.state, "queued")))
    .returning();
  if (!job) return;
  const runner = runners[job.kind];
  try {
    if (!runner) throw new AppError(503, "That kind of work is not available yet");
    const result = await runner({ db, job, services, now: startedAt });
    await db
      .update(agentJobs)
      .set({ state: "done", result, finishedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(agentJobs.id, job.id), eq(agentJobs.state, "running")));
  } catch (error) {
    if (!(error instanceof AppError)) console.error(`Job ${job.kind} failed`, error);
    await db
      .update(agentJobs)
      .set({
        state: "failed",
        // Only our own sentences are passed on to a call.
        error: error instanceof AppError ? error.message : FAILED,
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(agentJobs.id, job.id), eq(agentJobs.state, "running")));
  }
}

/**
 * For the worker: starts jobs nobody picked up, retries ones whose process went away,
 * and gives up on any too old to help.
 */
export async function sweepJobs(
  db: Db,
  services: AgentServices,
  { now = new Date(), runners = JOB_RUNNERS }: { now?: Date; runners?: Partial<Record<JobKind, JobRunner>> } = {},
) {
  const before = (ms: number) => new Date(now.getTime() - ms);
  const expired = await db
    .update(agentJobs)
    .set({ state: "expired", error: "That took too long, so it was stopped", updatedAt: now })
    .where(
      and(inArray(agentJobs.state, ["queued", "running"]), lt(agentJobs.createdAt, before(JOB_RULES.expireAfterMs))),
    )
    .returning({ id: agentJobs.id });
  const stale = await db
    .select()
    .from(agentJobs)
    .where(and(eq(agentJobs.state, "running"), lt(agentJobs.startedAt, before(JOB_RULES.staleAfterMs))));
  for (const job of stale) {
    const again = job.attempts < JOB_RULES.attempts;
    await db
      .update(agentJobs)
      .set(
        again
          ? { state: "queued", updatedAt: now }
          : { state: "failed", error: FAILED, finishedAt: now, updatedAt: now },
      )
      .where(and(eq(agentJobs.id, job.id), eq(agentJobs.state, "running")));
  }
  const waiting = await db
    .select({ id: agentJobs.id })
    .from(agentJobs)
    .where(and(eq(agentJobs.state, "queued"), lt(agentJobs.createdAt, before(JOB_RULES.pickUpAfterMs))))
    .orderBy(agentJobs.createdAt)
    .limit(10);
  for (const { id } of waiting) await runJob(db, services, id, { runners });
  return { expired: expired.length, retried: stale.length, ran: waiting.length };
}

/** What `check_job` tells a call. Only jobs of this call's client can be seen. */
export async function checkJob(db: Db, clientId: string, jobId: string): Promise<JobView> {
  const [job] = await db
    .select()
    .from(agentJobs)
    .where(and(eq(agentJobs.id, parseId(jobId)), eq(agentJobs.clientId, clientId)));
  if (!job) throw new AppError(404, "There is no such job on this call");
  return viewJob(job);
}
