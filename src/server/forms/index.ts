// Takes in what clients submit on the Google Forms, files it on the right book's
// brief, and says what is still missing. Account logins and personal details are
// locked away before anything is written: see vault.ts.
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { briefs, clients, formResponses, formSecrets, projects, timelineEntries } from "../../db/schema";
import { isAnswered } from "../../lib/brief-fields";
import { dateIn } from "../../lib/dates";
import type { StaffDto } from "../../lib/domain";
import { BRIEF_TYPE_LABELS, BRIEF_TYPES, type BriefType } from "../../lib/intake";
import type { FormResponseDto } from "../../lib/intake-types";
import { isAdmin } from "../../lib/roles";
import { holdsSecret } from "../../lib/screen";
import { requiredAnswers } from "../brief-schemas";
import { syncCardBriefs } from "../card-brief";
import { cameBack, onFormReceived, stopChasingForms } from "../form-received";
import { AppError } from "../errors";
import { guessContentType, listDriveFile } from "../files/registry";
import { businessTimeZone } from "../time-zone";
import { recordChange, requireProject } from "../timeline";
import { parseId } from "../validation";
import { type Answered, answerTo, briefAnswers } from "./answers";
import type { FormQuestion, FormReply, FormSource } from "./google";
import { seal, unseal } from "./vault";

type Env = Record<string, string | undefined>;

const FORM_NAMES: Record<BriefType, string> = {
  editing_proofreading: "EDITING",
  formatting_publishing: "FORMATTING",
  cover_design: "COVER",
  illustration: "ILLUSTRATION",
};

/** Stands in the link settings where the client's address goes. */
// Google writes the @ either way.
const SAMPLE_EMAIL = /client(%40|@)example.invalid/;

/** The form's link for this client, with their address filled in. Null: not set up. */
export function formLink(type: BriefType, email: string, env: Env = process.env) {
  const link = env[`GOOGLE_FORM_${FORM_NAMES[type]}_LINK`];
  return link ? link.replace(SAMPLE_EMAIL, encodeURIComponent(email)) : null;
}

// Everything on the formatting form's two account pages, and the same questions
// wherever else they might be moved to.
const PRIVATE_PAGE = /author\s*\/\s*publisher information|account creation/i;
const PRIVATE_QUESTION =
  /password|date of birth|^full name|^country or region|address line|^city$|^state\/province|postal code|cell phone/i;
const isPrivate = (q: FormQuestion) => PRIVATE_PAGE.test(q.page) || PRIVATE_QUESTION.test(q.title);

const KEPT_PRIVATELY = "[Kept privately: it reads like a password or ID number]";

/** What may be stored readably, and what must be locked. */
export function sortAnswers(questions: FormQuestion[], reply: FormReply) {
  const open: Answered[] = [];
  const locked: Answered[] = [];
  for (const question of questions) {
    const values = reply.answers[question.id];
    if (!values?.length) continue;
    const entry = { question: question.title, values };
    if (isPrivate(question)) locked.push(entry);
    else if (holdsSecret(values.join("\n"))) {
      locked.push(entry);
      open.push({ question: question.title, values: [KEPT_PRIVATELY] });
    } else open.push(entry);
  }
  return { open, locked };
}

const bare = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The one book this is about, or null if that is not certain. */
async function findProject(db: Db, type: BriefType, email: string, answers: Answered[]) {
  const [client] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(sql`lower(${clients.email}) = ${email}`);
  if (!client) return null;
  const books = await db
    .select({ id: projects.id, title: projects.bookTitle })
    .from(projects)
    .where(eq(projects.clientId, client.id));
  if (books.length <= 1) return books[0]?.id ?? null;

  const titles = ["What is the title of the book", "Title of the book", "Do you have a specific title"]
    .flatMap((opening) => answerTo(answers, opening))
    .map(bare);
  const named = books.filter((book) => titles.includes(bare(book.title)));
  if (named.length === 1) return named[0].id;

  const waiting = await db
    .select({ id: briefs.projectId })
    .from(briefs)
    .where(
      and(
        eq(briefs.type, type),
        inArray(briefs.status, ["sent", "needs_information"]),
        inArray(
          briefs.projectId,
          books.map((book) => book.id),
        ),
      ),
    );
  return waiting.length === 1 ? waiting[0].id : null;
}

/** Puts a response's answers on the book's brief and records what is still missing. */
async function fileInBrief(db: Db, projectId: string, responseRowId: string) {
  const [response] = await db.select().from(formResponses).where(eq(formResponses.id, responseRowId));
  const [secrets] = await db
    .select({ questions: formSecrets.questions })
    .from(formSecrets)
    .where(eq(formSecrets.formResponseId, responseRowId));
  const type = response.form;

  const { answers, unread } = briefAnswers(type, response.answers);
  // That they gave an account login says they have one. The login itself stays locked.
  if (secrets?.questions.some((q) => /password/i.test(q))) answers.hasPublishingAccount = true;

  const [current] = await db
    .select()
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), eq(briefs.type, type)))
    .for("update");
  const merged = { ...current?.answers, ...answers };
  const missing = requiredAnswers(type).filter((f) => !isAnswered(f, merged[f.key]));
  const next = {
    status: missing.length > 0 ? ("needs_information" as const) : ("submitted" as const),
    submittedOn: dateIn(businessTimeZone(), response.submittedAt),
    answers: merged,
  };
  await db
    .insert(briefs)
    .values({ ...next, projectId, type })
    .onConflictDoUpdate({
      target: [briefs.projectId, briefs.type],
      set: { ...next, updatedAt: new Date() },
    });
  await db
    .update(formResponses)
    .set({ projectId, unread, updatedAt: new Date() })
    .where(eq(formResponses.id, responseRowId));
  await listUploads(db, projectId, response);
  await syncCardBriefs(db, projectId, type);
  if (cameBack(current?.status, next.status)) await onFormReceived(db, projectId, type, response.submittedAt);
  await stopChasingForms(db, projectId);
  const left =
    missing.length > 0
      ? `still missing: ${missing.map((f) => f.label).join("; ")}`
      : "all required answers are in";
  await db.insert(timelineEntries).values({
    projectId,
    occurredAt: response.submittedAt,
    recordedByType: "system",
    kind: "record_change",
    summary: `${BRIEF_TYPE_LABELS[type]}: received from the Google Form; ${left}`,
  });
  return { missing: missing.map((f) => f.label), unread };
}

/** How a form gives an uploaded file: its name, then its Drive link. */
export const UPLOADED = /^(.+) https:\/\/drive\.google\.com\/open\?id=([\w-]+)$/;

/** Lists the files uploaded on a form, so June can find and read them. */
async function listUploads(db: Db, projectId: string, response: typeof formResponses.$inferSelect) {
  const [project] = await db.select({ clientId: projects.clientId }).from(projects).where(eq(projects.id, projectId));
  for (const { values } of response.answers) {
    for (const value of values) {
      const upload = UPLOADED.exec(value);
      if (!upload) continue;
      await listDriveFile(db, {
        clientId: project.clientId,
        projectId,
        source: "form",
        sourceRef: response.id,
        name: upload[1],
        contentType: guessContentType(upload[1]),
        driveFileId: upload[2],
        receivedAt: response.submittedAt,
      });
    }
  }
}

/** Takes in one submission. Returns null if it has been read already. */
export async function takeReply(
  db: Db,
  type: BriefType,
  questions: FormQuestion[],
  reply: FormReply,
  env: Env = process.env,
) {
  return db.transaction(async (tx) => {
    const [known] = await tx
      .select()
      .from(formResponses)
      .where(eq(formResponses.responseId, reply.id))
      .for("update");
    // The same submission again, unless the client has since changed it.
    if (known && known.submittedAt >= reply.submittedAt) return null;

    const { open, locked } = sortAnswers(questions, reply);
    // The address in the question was filled in by our own link. Google's record of
    // the sender, where a form keeps one, may be another of theirs.
    const given = [answerTo(open, "Email Address")[0], reply.email]
      .map((address) => address?.trim().toLowerCase())
      .filter((address) => address !== undefined && address !== "") as string[];
    let projectId = known?.projectId ?? null;
    for (const address of given) projectId ??= await findProject(tx, type, address, open);
    const email = given[0] ?? null;

    const values = { form: type, submittedAt: reply.submittedAt, email, answers: open, projectId };
    const [row] = await tx
      .insert(formResponses)
      .values({ ...values, responseId: reply.id })
      .onConflictDoUpdate({
        target: formResponses.responseId,
        set: { ...values, updatedAt: new Date() },
      })
      .returning();

    if (locked.length > 0) {
      const secret = {
        questions: locked.map((a) => a.question),
        sealed: seal(locked, row.id, env),
      };
      await tx
        .insert(formSecrets)
        .values({ ...secret, formResponseId: row.id })
        .onConflictDoUpdate({
          target: formSecrets.formResponseId,
          set: { ...secret, updatedAt: new Date() },
        });
    }
    const filed = projectId ? await fileInBrief(tx, projectId, row.id) : null;
    return { id: row.id, form: type, email, projectId, filed };
  });
}

/** Reads every form that is set up, and takes in what is new. */
export async function checkForms(db: Db, source: FormSource, env: Env = process.env) {
  const taken = [];
  for (const type of BRIEF_TYPES) {
    const formId = env[`GOOGLE_FORM_${FORM_NAMES[type]}_ID`];
    if (!formId) continue;
    const replies = await source.replies(formId);
    if (replies.length === 0) continue;
    const questions = await source.questions(formId);
    for (const reply of replies) {
      const result = await takeReply(db, type, questions, reply, env);
      if (result) taken.push(result);
    }
  }
  return taken;
}

const FORMS_LOCK = 84720015;

/** Checks the forms unless another process is checking them right now. Null if it was. */
export async function checkFormsOnce(db: Db, source: FormSource, env: Env = process.env) {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ got: boolean }>(sql`select pg_try_advisory_xact_lock(${FORMS_LOCK}) as got`);
    if (!rows[0]?.got) return null;
    return checkForms(tx, source, env);
  });
}

/** For a submission the CRM could not match to a book, such as a mistyped address. */
export async function placeResponse(db: Db, responseRowId: string, projectId: string) {
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    const [response] = await tx
      .select({ projectId: formResponses.projectId })
      .from(formResponses)
      .where(eq(formResponses.id, parseId(responseRowId)))
      .for("update");
    if (!response) throw new AppError(404, "Form response not found");
    if (response.projectId) throw new AppError(409, "That response is already on a book");
    return fileInBrief(tx, id, responseRowId);
  });
}

export const recentResponses = (db: Db, limit = 20) =>
  db.select().from(formResponses).orderBy(desc(formResponses.submittedAt)).limit(limit);

/** The project's manager, or an admin. */
async function mayOpen(db: Db, actor: StaffDto, projectId: string) {
  const [project] = await db
    .select({ pmId: projects.pmId })
    .from(projects)
    .where(eq(projects.id, projectId));
  return isAdmin(actor.role) || project?.pmId === actor.id;
}

export async function listFormResponses(
  db: Db,
  actor: StaffDto,
  projectId: string,
): Promise<FormResponseDto[]> {
  const id = await requireProject(db, projectId);
  const canOpen = await mayOpen(db, actor, id);
  const rows = await db
    .select({ response: formResponses, privateQuestions: formSecrets.questions })
    .from(formResponses)
    .leftJoin(formSecrets, eq(formSecrets.formResponseId, formResponses.id))
    .where(eq(formResponses.projectId, id))
    .orderBy(desc(formResponses.submittedAt));
  return rows.map(({ response, privateQuestions }) => ({
    id: response.id,
    type: response.form,
    submittedAt: response.submittedAt.toISOString(),
    answers: response.answers,
    unread: response.unread,
    privateQuestions: privateQuestions ?? [],
    canOpen,
  }));
}

/** Shows the locked answers. Who looked, and when, goes on the timeline for good. */
export async function openPrivate(
  db: Db,
  actor: StaffDto,
  projectId: string,
  responseRowId: string,
  env: Env = process.env,
) {
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    if (!(await mayOpen(tx, actor, id))) {
      throw new AppError(403, "Only the project manager and admins can see these details");
    }
    const [row] = await tx
      .select({ type: formResponses.form, sealed: formSecrets.sealed, rowId: formResponses.id })
      .from(formResponses)
      .innerJoin(formSecrets, eq(formSecrets.formResponseId, formResponses.id))
      .where(and(eq(formResponses.id, parseId(responseRowId)), eq(formResponses.projectId, id)));
    if (!row) throw new AppError(404, "There are no private details here");
    const answers = unseal<Answered[]>(row.sealed, row.rowId, env);
    await recordChange(tx, actor, id, `${BRIEF_TYPE_LABELS[row.type]}: private details viewed`);
    return { answers };
  });
}
