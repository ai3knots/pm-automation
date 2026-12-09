// What the background worker does each round. A job that fails is reported and the
// others still run, so one broken mailbox never stops the reminders.

export type Job = {
  name: string;
  /** What happened, or null if there was nothing to report. */
  run: () => Promise<string | null>;
};

export type JobResult = { name: string; ok: boolean; note: string | null };

export async function runJobs(jobs: Job[], log: (line: string) => void = () => {}): Promise<JobResult[]> {
  const results: JobResult[] = [];
  for (const job of jobs) {
    try {
      const note = await job.run();
      if (note) log(`${job.name}: ${note}`);
      results.push({ name: job.name, ok: true, note });
    } catch (error) {
      const note = error instanceof Error ? error.message : String(error);
      log(`${job.name} failed: ${note}`);
      results.push({ name: job.name, ok: false, note });
    }
  }
  return results;
}
