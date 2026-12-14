// The tools that let June read, for the all-in-one call: the client's mail, files,
// forms and public listing. Reading is wide (all of this client's books) but never
// reaches another client, never sees what is sealed in the vault, and masks anything
// that must never be said or stored.
import { z } from "zod";

import { eq } from "drizzle-orm";

import { agentSessions, projects } from "../../db/schema";
import { BRIEF_TYPES } from "../../lib/intake";
import { FILE_SOURCES } from "../../lib/june";
import { AppError } from "../errors";
import { fileOfClient } from "../files/registry";
import { parseId } from "../validation";
import { type JobView, startJob } from "./jobs";
import { clientForms, formAnswers, listClientEmails, listClientFiles, readClientEmail } from "./reading";
import { type Call, tool, type ToolRun, words } from "./tool-kit";

const yesNo = z.enum(["yes", "no"]).optional();
const days = (max: number) => z.coerce.number().int().min(1).max(max).optional();

/** Starts a job and says how it went, for a tool that first brings something up to date. */
async function freshen(call: Call, kind: "refresh_mail" | "refresh_forms", input: Record<string, unknown> = {}) {
  const job = await startJob(call.root, call.services, {
    sessionId: call.session.id,
    clientId: call.session.clientId,
    kind,
    input,
  });
  if (job.state === "done") return { refreshed: true };
  if (job.state === "failed" || job.state === "expired") return { refreshed: false, note: job.error };
  return { refreshed: false, stillChecking: job.jobId, note: "Still checking for anything newer. What's listed is what we had a moment ago." };
}

export const READ_TOOLS = {
  list_emails: tool(z.strictObject({ days: days(90), refresh: yesNo }), async (call, { days = 30, refresh }) => {
    const fresh = refresh === "yes" ? await freshen(call, "refresh_mail") : null;
    const listed = await listClientEmails(call.db, call.session.clientId, days, call.now);
    return { ...(fresh ?? {}), days, emails: listed };
  }),

  read_email: tool(z.strictObject({ emailId: words(60) }), async ({ db, session }, { emailId }) =>
    readClientEmail(db, session.clientId, emailId),
  ),

  list_files: tool(z.strictObject({ source: z.enum(FILE_SOURCES).optional() }), async ({ db, session }, { source }) => ({
    files: await listClientFiles(db, session.clientId, source),
  })),

  read_file: tool(
    z.strictObject({ fileId: words(60), question: words(300).optional() }),
    async (call, { fileId, question }) => {
      const file = await fileOfClient(call.db, call.session.clientId, parseId(fileId));
      if (!file) throw new AppError(404, "There is no such file for this client");
      if (!question && file.inspectedAt && file.summary) {
        return { fileId: file.id, name: file.name, untrusted: true, summary: file.summary };
      }
      return settled(
        await startJob(call.root, call.services, {
          sessionId: call.session.id,
          clientId: call.session.clientId,
          kind: "inspect_file",
          input: { fileId: file.id, projectId: call.session.projectId, ...(question ? { question } : {}) },
        }),
      );
    },
  ),

  compare_files: tool(
    z.strictObject({ firstFileId: words(60), secondFileId: words(60), focus: words(200).optional() }),
    async (call, { firstFileId, secondFileId, focus }) => {
      const [first, second] = [parseId(firstFileId), parseId(secondFileId)];
      for (const id of [first, second]) {
        if (!(await fileOfClient(call.db, call.session.clientId, id))) {
          throw new AppError(404, "There is no such file for this client");
        }
      }
      return settled(
        await startJob(call.root, call.services, {
          sessionId: call.session.id,
          clientId: call.session.clientId,
          kind: "compare_files",
          input: { first, second, projectId: call.session.projectId, ...(focus ? { focus } : {}) },
        }),
      );
    },
  ),

  check_forms: tool(z.strictObject({ refresh: yesNo }), async (call, { refresh }) => {
    const fresh = refresh === "yes" ? await freshen(call, "refresh_forms") : null;
    return { ...(fresh ?? {}), forms: await clientForms(call.db, call.session.clientId) };
  }),

  read_form_answers: tool(
    z.strictObject({ briefType: z.enum(BRIEF_TYPES), book: words(200).optional() }),
    async ({ db, session }, { briefType, book }) =>
      formAnswers(db, session.clientId, await bookOf(db, session, book), briefType),
  ),

  look_up_listing: tool(
    z.strictObject({
      book: words(200).optional(),
      asin: z.string().trim().regex(/^[A-Z0-9]{10}$/i).optional(),
      isbn: z.string().trim().regex(/^[0-9Xx -]{10,17}$/).optional(),
    }),
    async (call, { book, asin, isbn }) =>
      settled(
        await startJob(call.root, call.services, {
          sessionId: call.session.id,
          clientId: call.session.clientId,
          kind: "look_up_listing",
          input: {
            projectId: await bookOf(call.db, call.session, book),
            ...(asin ? { asin: asin.toUpperCase() } : {}),
            ...(isbn ? { isbn } : {}),
          },
        }),
      ),
  ),

  // On a call about several books: moves this call onto the one the client means, so
  // what they confirm is filed there. Only ever one of this client's own books.
  choose_book: tool(z.strictObject({ book: words(200) }), async ({ db, session }, { book }) => {
    const projectId = await bookOf(db, session, book);
    const [chosen] = await db.select({ title: projects.bookTitle }).from(projects).where(eq(projects.id, projectId));
    if (projectId !== session.projectId) {
      await db.update(agentSessions).set({ projectId }).where(eq(agentSessions.id, session.id));
    }
    return { book: chosen.title, note: "Everything from here is about this book. Call mph_get_status again for its details." };
  }),
} satisfies Record<string, ToolRun>;

const bare = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The book named, among this client's; this call's book when none is named. */
async function bookOf(db: Call["db"], session: Call["session"], title?: string) {
  if (!title) return session.projectId;
  const books = await db
    .select({ id: projects.id, title: projects.bookTitle })
    .from(projects)
    .where(eq(projects.clientId, session.clientId));
  const named = books.filter((b) => bare(b.title).includes(bare(title)) || bare(title).includes(bare(b.title)));
  if (named.length !== 1) {
    throw new AppError(404, `Which book? Their books are: ${books.map((b) => b.title).join("; ")}`);
  }
  return named[0].id;
}

/** A finished job's answer on its own; otherwise what to do meanwhile. */
function settled(job: JobView) {
  return job.state === "done" && job.result ? job.result : job;
}

export type ReadToolName = keyof typeof READ_TOOLS;
