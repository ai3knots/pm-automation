// What each kind of background job does. Each runner returns what the call is told, or
// throws an AppError whose message may be read to the caller.
import { and, desc, eq, isNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { type agentJobs, agentSessions, clientFiles, projects } from "../../db/schema";
import type { JobKind } from "../../lib/june";
import { AppError } from "../errors";
import { askFile, compareFiles, inspectFile } from "../files/inspect";
import { fileOfClient } from "../files/registry";
import { checkFormsOnce } from "../forms";
import { checkMailOnce } from "../mail";
import { aiListingSource, aiCoverChecker, lookUpListing } from "../web/listing";
import { followUp } from "./records";
import type { AgentServices } from "./services";

export type JobRow = typeof agentJobs.$inferSelect;

export type JobRunner = (work: {
  db: Db;
  job: JobRow;
  services: AgentServices;
  now: Date;
}) => Promise<Record<string, unknown>>;

/** Filled in as each kind of work is built. A kind with no runner fails at once. */
export const JOB_RUNNERS: Partial<Record<JobKind, JobRunner>> = {
  // Brings in any new mail. If the worker is already checking, that check will do.
  refresh_mail: async ({ db, services, now }) => {
    const mailbox = services.mailbox();
    if (!mailbox) throw new AppError(503, "The mailbox can't be checked right now");
    const taken = await checkMailOnce(db, mailbox, now);
    return { checked: taken !== null, newEmails: taken?.length ?? 0 };
  },

  // Brings in any new form submissions. If the worker is already checking, that will do.
  refresh_forms: async ({ db, services }) => {
    const forms = services.forms();
    if (!forms) throw new AppError(503, "The forms can't be checked right now");
    const taken = await checkFormsOnce(db, forms, services.env);
    return { checked: taken !== null, newSubmissions: taken?.length ?? 0 };
  },

  // Reads a file, or answers a question from it.
  inspect_file: async ({ db, job, services, now }) => {
    const { fileId, question, projectId } = job.input as { fileId: string; question?: string; projectId: string };
    const file = await fileOfClient(db, job.clientId, fileId);
    if (!file) throw new AppError(404, "There is no such file for this client");
    const use = { db, services, projectId, now };
    if (question) return { fileId, name: file.name, untrusted: true, question, ...(await askFile(use, file, question)) };
    if (file.inspectedAt && file.summary) return { fileId, name: file.name, untrusted: true, summary: file.summary };
    return { fileId, name: file.name, untrusted: true, summary: await inspectFile(use, file) };
  },

  // What is live online for the book, against our records.
  look_up_listing: async ({ db, job, services, now }) => {
    const given = job.input as { projectId: string; asin?: string; isbn?: string; title?: string };
    const [session] = job.sessionId ? await db.select().from(agentSessions).where(eq(agentSessions.id, job.sessionId)) : [];
    if (!session) throw new AppError(404, "That call has ended");
    return lookUpListing(
      {
        db,
        projectId: given.projectId,
        now,
        source: aiListingSource(services),
        raiseCard: async (title, description) => void (await followUp(db, session, title, now, { description })),
        checkCover: aiCoverChecker({ db, services, projectId: given.projectId, now }),
      },
      given,
    );
  },

  compare_files: async ({ db, job, services, now }) => {
    const { first, second, focus, projectId } = job.input as { first: string; second: string; focus?: string; projectId: string };
    const [a, b] = [await fileOfClient(db, job.clientId, first), await fileOfClient(db, job.clientId, second)];
    if (!a || !b) throw new AppError(404, "There is no such file for this client");
    const compared = await compareFiles({ db, services, projectId, now }, a, b, focus);
    return { first: a.name, second: b.name, untrusted: true, ...compared };
  },
};

/**
 * For the worker: reads new client files ahead of any call, so that June has them at
 * once. A few at a time; files it could not read are not retried here.
 */
export async function readNewFiles(db: Db, services: AgentServices, now = new Date(), limit = 3) {
  if (!services.ai()) return 0;
  const waiting = await db
    .select({ file: clientFiles, projectId: projects.id })
    .from(clientFiles)
    .innerJoin(projects, eq(projects.clientId, clientFiles.clientId))
    .where(and(isNull(clientFiles.inspectedAt), isNull(clientFiles.error)))
    .orderBy(desc(clientFiles.receivedAt), desc(projects.createdAt))
    .limit(limit * 4);
  let read = 0;
  const seen = new Set<string>();
  for (const { file, projectId } of waiting) {
    if (seen.has(file.id) || read >= limit) continue;
    seen.add(file.id);
    try {
      await inspectFile({ db, services, projectId: file.projectId ?? projectId, now }, file);
    } catch {
      // The error is written on the file; June will say it couldn't be read.
    }
    read += 1;
  }
  return read;
}
