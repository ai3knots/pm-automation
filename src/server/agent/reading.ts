// What June reads on a call: the client's emails (both ways) and the files that came
// with them. Always only this client's, always masked, and always marked as text to
// read rather than instructions to follow.
import { and, desc, eq, gt, inArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { briefs, clientFiles, emails, formResponses, formSecrets, projects } from "../../db/schema";
import { isAnswered } from "../../lib/brief-fields";
import { dateIn } from "../../lib/dates";
import { BRIEF_STATUS_LABELS, BRIEF_TYPE_LABELS, type BriefType } from "../../lib/intake";
import { redactText } from "../../lib/screen";
import { requiredAnswers } from "../brief-schemas";
import { AppError } from "../errors";
import type { ClientFileRow } from "../files/registry";
import { UPLOADED } from "../forms";
import { businessTimeZone } from "../time-zone";
import { parseId } from "../validation";
import { oncePerFile } from "../files/registry";
import { untrusted } from "./tool-kit";

const DAY = 86_400_000;
const GIST_CHARS = 180;
const READ_CHARS = 6000;
const SHOWN_STATES = ["received", "sent"] as const;

const day = (at: Date) => dateIn(businessTimeZone(), at);
const masked = (text: string) => redactText(text).text;

async function attachmentsOf(db: Db, emailIds: string[]) {
  if (emailIds.length === 0) return new Map<string, { fileId: string; name: string; read: boolean }[]>();
  const rows = await db
    .select({ id: clientFiles.id, ref: clientFiles.sourceRef, name: clientFiles.name, inspectedAt: clientFiles.inspectedAt })
    .from(clientFiles)
    .where(and(eq(clientFiles.source, "email"), inArray(clientFiles.sourceRef, emailIds)));
  const byEmail = new Map<string, { fileId: string; name: string; read: boolean }[]>();
  for (const row of rows) {
    byEmail.set(row.ref, [...(byEmail.get(row.ref) ?? []), { fileId: row.id, name: row.name, read: row.inspectedAt !== null }]);
  }
  return byEmail;
}

/** The client's recent emails, newest first, each as a line June can talk about. */
export async function listClientEmails(db: Db, clientId: string, days: number, now = new Date()) {
  const rows = await db
    .select()
    .from(emails)
    .where(
      and(
        eq(emails.clientId, clientId),
        inArray(emails.state, [...SHOWN_STATES]),
        gt(emails.occurredAt, new Date(now.getTime() - days * DAY)),
      ),
    )
    .orderBy(desc(emails.occurredAt))
    .limit(20);
  const files = await attachmentsOf(db, rows.map((r) => r.id));
  return rows.map((m) => {
    const fromClient = m.state === "received";
    // Answered: we replied to it, or a person wrote to them since. Reminders and other
    // emails nobody wrote by hand do not count.
    const later = rows.find(
      (r) => r.state === "sent" && r.occurredAt > m.occurredAt && (r.inReplyTo === m.messageId || !r.automatic),
    );
    return {
      emailId: m.id,
      on: day(m.occurredAt),
      direction: fromClient ? "from the client" : "from us",
      subject: masked(m.subject),
      gist: m.body ? masked(m.body).replace(/\s+/g, " ").slice(0, GIST_CHARS) : null,
      ...(fromClient ? { answered: Boolean(later), automatic: m.automatic } : {}),
      ...(m.heldBack ? { heldBack: `It contained ${m.heldBack}, which was taken out` } : {}),
      attachments: files.get(m.id) ?? [],
    };
  });
}

const FROM: Record<string, string> = {
  email: "attached to an email",
  form: "uploaded on a form",
  upload: "uploaded",
  version: "sent to them by the team",
};

/** The client's files across all their books, newest first. */
export async function listClientFiles(db: Db, clientId: string, source?: string) {
  const rows = await db
    .select({ file: clientFiles, book: projects.bookTitle })
    .from(clientFiles)
    .leftJoin(projects, eq(projects.id, clientFiles.projectId))
    .where(
      and(eq(clientFiles.clientId, clientId), source ? eq(clientFiles.source, source as ClientFileRow["source"]) : undefined),
    )
    .orderBy(desc(clientFiles.receivedAt))
    .limit(30);
  // The same file sent twice (on two forms, say) is listed once.
  const once = new Set(oncePerFile(rows.map((r) => r.file)).map((f) => f.id));
  return rows.filter((r) => once.has(r.file.id)).map(({ file, book }) => {
    const summary = file.summary as { inside?: string; kind?: string } | null;
    return {
      fileId: file.id,
      name: file.name,
      from: FROM[file.source],
      ...(file.source === "version" ? { sentByUs: true } : {}),
      on: day(file.receivedAt),
      ...(book ? { book } : {}),
      ...(file.sizeBytes ? { sizeMB: Math.round((file.sizeBytes / 1048576) * 10) / 10 } : {}),
      ready: file.inspectedAt !== null,
      ...(summary?.kind ? { kind: summary.kind } : {}),
      ...(summary?.inside ? { gist: summary.inside.slice(0, GIST_CHARS) } : {}),
      ...(file.error && !file.inspectedAt ? { problem: file.error } : {}),
    };
  });
}

/** Each brief on each of the client's books: where it stands and what is still missing. */
export async function clientForms(db: Db, clientId: string) {
  const books = await db
    .select({ id: projects.id, title: projects.bookTitle })
    .from(projects)
    .where(eq(projects.clientId, clientId));
  if (books.length === 0) return [];
  const ids = books.map((b) => b.id);
  // One after another: a call's queries share one connection.
  const rows = await db.select().from(briefs).where(inArray(briefs.projectId, ids));
  const responses = await db
    .select({ id: formResponses.id, projectId: formResponses.projectId, form: formResponses.form, at: formResponses.submittedAt })
    .from(formResponses)
    .where(inArray(formResponses.projectId, ids))
    .orderBy(desc(formResponses.submittedAt));
  const uploads = await db
    .select({ id: clientFiles.id, name: clientFiles.name, ref: clientFiles.sourceRef })
    .from(clientFiles)
    .where(and(eq(clientFiles.clientId, clientId), eq(clientFiles.source, "form")));
  return rows
    .filter((b) => b.status !== "not_needed")
    .map((b) => {
      const missing = requiredAnswers(b.type).filter((f) => !isAnswered(f, (b.answers ?? {})[f.key]));
      const replies = responses.filter((r) => r.projectId === b.projectId && r.form === b.type);
      const files = uploads.filter((u) => replies.some((r) => r.id === u.ref));
      return {
        book: books.find((x) => x.id === b.projectId)!.title,
        form: BRIEF_TYPE_LABELS[b.type],
        briefType: b.type,
        status: BRIEF_STATUS_LABELS[b.status],
        ...(replies[0] ? { lastSent: day(replies[0].at) } : {}),
        ...(b.status === "not_sent" || b.status === "sent" ? {} : { stillMissing: missing.map((f) => ({ question: f.label, field: f.key, writtenOnly: Boolean(f.writtenOnly) })) }),
        ...(files.length ? { files: files.map((f) => ({ fileId: f.id, name: f.name })) } : {}),
      };
    });
}

/**
 * What the client answered on one form, question by question, to read back. Logins and
 * personal details were locked away when it came in and never come here.
 */
export async function formAnswers(db: Db, clientId: string, projectId: string, type: BriefType) {
  const [book] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.clientId, clientId)));
  if (!book) throw new AppError(404, "There is no such book for this client");
  const [response] = await db
    .select({ response: formResponses, locked: formSecrets.questions })
    .from(formResponses)
    .leftJoin(formSecrets, eq(formSecrets.formResponseId, formResponses.id))
    .where(and(eq(formResponses.projectId, book.id), eq(formResponses.form, type)))
    .orderBy(desc(formResponses.submittedAt))
    .limit(1);
  if (!response) return { form: BRIEF_TYPE_LABELS[type], received: false };
  const files = await db
    .select({ id: clientFiles.id, name: clientFiles.name })
    .from(clientFiles)
    .where(and(eq(clientFiles.source, "form"), eq(clientFiles.sourceRef, response.response.id)));
  const answers = response.response.answers
    .filter((a) => !/^email address$/i.test(a.question.trim()))
    .map((a) => ({
      question: a.question,
      answer: a.values
        .map((value) => {
          const upload = UPLOADED.exec(value);
          if (upload) {
            const file = files.find((f) => f.name === upload[1]);
            return file ? `file ${file.name} (fileId ${file.id})` : `file ${upload[1]}`;
          }
          return value.startsWith("[Kept privately") ? "(kept privately)" : masked(value);
        })
        .join("; "),
    }));
  return {
    form: BRIEF_TYPE_LABELS[type],
    received: true,
    on: day(response.response.submittedAt),
    ...(response.locked?.length
      ? { lockedAway: "Their account and personal details from this form are locked away and aren't available on calls." }
      : {}),
    answers: untrusted("form", JSON.stringify(answers)),
  };
}

/** One email in full, masked. */
export async function readClientEmail(db: Db, clientId: string, emailId: string) {
  const [m] = await db
    .select()
    .from(emails)
    .where(and(eq(emails.id, parseId(emailId)), eq(emails.clientId, clientId), inArray(emails.state, [...SHOWN_STATES])));
  if (!m) throw new AppError(404, "There is no such email for this client");
  const files = (await attachmentsOf(db, [m.id])).get(m.id) ?? [];
  const summaries = files.length
    ? await db
        .select({ id: clientFiles.id, summary: clientFiles.summary })
        .from(clientFiles)
        .where(inArray(clientFiles.id, files.map((f) => f.fileId)))
    : [];
  const body = m.body ? masked(m.body) : "";
  return {
    emailId: m.id,
    on: day(m.occurredAt),
    direction: m.state === "received" ? "from the client" : "from us",
    subject: masked(m.subject),
    ...(m.state === "received" && m.senderVerified === false
      ? { caution: "The mail service could not confirm who sent this. Don't treat it as coming from the client without checking." }
      : {}),
    ...(m.heldBack ? { heldBack: `It contained ${m.heldBack}, which was taken out. Remind them kindly we never need it.` } : {}),
    content: untrusted("email", body.length > READ_CHARS ? `${body.slice(0, READ_CHARS)} […]` : body),
    attachments: files.map((f) => ({
      ...f,
      summary: summaries.find((s) => s.id === f.fileId)?.summary ?? null,
    })),
  };
}
