// Emails a client the links to the forms their book needs, and marks those sent.
import { and, eq, inArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { briefs, clients, projects, timelineEntries } from "../../db/schema";
import { dateIn } from "../../lib/dates";
import { BRIEF_TYPE_LABELS, type BriefType } from "../../lib/intake";
import { AppError } from "../errors";
import { mayAutoEmail, type Mailbox, sendEmail } from "../mail";
import { businessTimeZone } from "../time-zone";
import { requireProject } from "../timeline";
import { formLink } from "./index";

type Env = Record<string, string | undefined>;

/** What each form is called where the client sees it. */
export const FORM_TITLES: Record<BriefType, string> = {
  cover_design: "Book Cover Questionnaire",
  editing_proofreading: "Editing & Proofreading Form",
  formatting_publishing: "Book Formatting and Publishing Form",
  illustration: "Illustration Brief Form",
};

function message(name: string, bookTitle: string, forms: { type: BriefType; link: string }[]) {
  const list = forms.map((f) => `${FORM_TITLES[f.type]}\n${f.link}`).join("\n\n");
  return `Hello ${name},

Thank you for choosing Marketing & Publishing House. We are getting "${bookTitle}" under way, and these forms tell our team what you want:

${list}

Each link already has your email address filled in. Please keep that address, so your answers reach the right book. A form that lets you attach files will ask you to sign in to a Google account.

If anything is unclear, just reply to this email.

Marketing & Publishing House`;
}

export type SendResult = { sent: BriefType[] } | { held: string };

/**
 * Automatic sending covers forms not sent yet, to listed addresses only. A person
 * sending also resends whatever is still awaited.
 */
export async function sendFormLinks(
  db: Db,
  mailbox: Mailbox | undefined,
  projectId: string,
  {
    automatic = false,
    env = process.env,
    now = new Date(),
  }: { automatic?: boolean; env?: Env; now?: Date } = {},
): Promise<SendResult> {
  const id = await requireProject(db, projectId);
  const [book] = await db
    .select({ title: projects.bookTitle, name: clients.name, email: clients.email })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, id));
  if (!book.email) return { held: "the client has no email address" };

  const wanted = automatic ? (["not_sent"] as const) : (["not_sent", "sent", "needs_information"] as const);
  const waiting = await db
    .select({ type: briefs.type })
    .from(briefs)
    .where(and(eq(briefs.projectId, id), inArray(briefs.status, [...wanted])));
  const forms = waiting.flatMap(({ type }) => {
    const link = formLink(type, book.email!, env);
    return link ? [{ type, link }] : [];
  });
  if (forms.length === 0) return { held: "there are no forms to send" };
  if (automatic && !mayAutoEmail(book.email, env)) {
    return { held: "the client's address is not on EMAIL_ALLOWLIST, so nothing was emailed automatically" };
  }
  if (!mailbox) return { held: "email is not set up" };

  try {
    await sendEmail(
      db,
      mailbox,
      {
        to: book.email,
        projectId: id,
        subject: `Your forms for ${book.title}`,
        text: message(book.name, book.title, forms),
      },
      { env, now },
    );
  } catch (error) {
    if (error instanceof AppError) return { held: error.message };
    throw error;
  }

  const sent = forms.map((f) => f.type);
  await db
    .update(briefs)
    .set({ status: "sent", sentOn: dateIn(businessTimeZone(), now), updatedAt: now })
    .where(and(eq(briefs.projectId, id), inArray(briefs.type, sent), eq(briefs.status, "not_sent")));
  await db.insert(timelineEntries).values({
    projectId: id,
    occurredAt: now,
    recordedByType: "system",
    kind: "record_change",
    summary: `Form links emailed: ${sent.map((type) => BRIEF_TYPE_LABELS[type]).join("; ")}`,
  });
  return { sent };
}
