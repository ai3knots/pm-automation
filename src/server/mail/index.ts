// Sending from the company mailbox, and taking in what arrives. How the mail
// travels is passed in (see gmail.ts), so none of this needs a mail server.
import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNotNull, max, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { clients, emails, projects, timelineEntries } from "../../db/schema";
import type { UnmatchedEmailDto } from "../../lib/account-work";
import type { ProjectEmailDto, StaffDto } from "../../lib/domain";
import { redactText, SCREEN_REASON_LABELS, sensitiveIn } from "../../lib/screen";
import { AppError } from "../errors";
import { keepFile } from "../files/registry";
import { emailPlacement, parse, parseId } from "../validation";
import { type IncomingMail, parseMail } from "./parse";

export type Outgoing = {
  messageId: string;
  to: string;
  subject: string;
  text: string;
  /** The message this answers, so the client's mail program keeps the thread together. */
  inReplyTo?: string;
  files?: OutgoingFile[];
};

export type OutgoingFile = { name: string; contentType: string; bytes: Uint8Array };

/** What one email may carry in files, all together. Gmail refuses more than 25 MB. */
export const MAX_EMAIL_FILES_BYTES = 20 * 1024 * 1024;

export type Mailbox = {
  /** The address mail goes out from. */
  address: string;
  send(mail: Outgoing): Promise<void>;
  /** Messages in the inbox after this one, oldest first. Without it, recent ones. */
  fetchAfter(uid: number | null): Promise<{ uid: number; raw: Uint8Array }[]>;
};

type Env = Record<string, string | undefined>;

const tidy = (address: string) => address.trim().toLowerCase();

const allowlist = (env: Env) => (env.EMAIL_ALLOWLIST ?? "").split(",").map(tidy).filter(Boolean);

/** On the list. "@example.com" is a whole domain, "*" is anyone. */
function listed(address: string, entries: string[]) {
  const to = tidy(address);
  return entries.some(
    (entry) => entry === "*" || (entry.startsWith("@") ? to.endsWith(entry) : to === entry),
  );
}

/** For email a person sends. A blank list allows anyone. */
export function mayEmail(address: string, env: Env = process.env) {
  const entries = allowlist(env);
  return entries.length === 0 || listed(address, entries);
}

/** For email nobody presses send on. A blank list allows no one. */
export function mayAutoEmail(address: string, env: Env = process.env) {
  return listed(address, allowlist(env));
}

/** A plus tag is left off: mail from ann+books@example.com is from ann@example.com. */
export const withoutTag = (address: string) => tidy(address).replace(/^([^@+]+)\+[^@]*@/, "$1@");

/** The client with this address: exactly, or else the one client it is without a plus tag. */
async function clientAt(db: Db, address: string) {
  const [exact] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(sql`lower(${clients.email}) = ${address}`);
  if (exact) return exact.id;
  const untagged = await db
    .select({ id: clients.id })
    .from(clients)
    .where(sql`regexp_replace(lower(${clients.email}), '[+][^@]*@', '@') = ${withoutTag(address)}`)
    .limit(2);
  return untagged.length === 1 ? untagged[0].id : null;
}

/**
 * The client whose address this is, and the book it is about if that is clear. A reply in
 * one of our own threads belongs to that thread's client and book, even from an address
 * we do not know; `otherAddress` then says so, and the sender is not taken as proven.
 */
async function whose(db: Db, address: string, thread: (string | null)[]) {
  const ids = [...new Set(thread.filter((id): id is string => !!id))];
  const [replied] = ids.length
    ? await db
        .select({ clientId: emails.clientId, projectId: emails.projectId })
        .from(emails)
        .where(and(inArray(emails.messageId, ids), isNotNull(emails.clientId)))
        .orderBy(desc(emails.occurredAt))
        .limit(1)
    : [];
  const clientId = await clientAt(db, address);
  const found = replied?.clientId ?? clientId;
  if (!found) return { clientId: null, projectId: null, otherAddress: false };
  const otherAddress = !!replied?.clientId && replied.clientId !== clientId;
  if (replied?.projectId) return { clientId: found, projectId: replied.projectId, otherAddress };
  const books = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.clientId, found));
  return { clientId: found, projectId: books.length === 1 ? books[0].id : null, otherAddress };
}

/** That mail went or came, without what it said. */
async function note(
  db: Db,
  projectId: string,
  occurredAt: Date,
  summary: string,
  recordedByType: "system" | "ai" = "system",
) {
  await db.insert(timelineEntries).values({
    projectId,
    occurredAt,
    recordedByType,
    kind: "email",
    summary,
  });
}

export async function sendEmail(
  db: Db,
  mailbox: Mailbox,
  input: {
    to: string;
    subject: string;
    text: string;
    projectId?: string;
    inReplyTo?: string;
    /** Sent as attachments. Their names are screened like the text. */
    files?: OutgoingFile[];
  },
  {
    env = process.env,
    now = new Date(),
    auto = false,
  }: {
    env?: Env;
    now?: Date;
    /** Nobody pressed send: the stricter list applies (a blank list allows no one). */
    auto?: boolean;
  } = {},
) {
  const to = tidy(input.to);
  const subject = input.subject.replace(/\s+/g, " ").trim();
  const text = input.text.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new AppError(400, "That is not an email address");
  if (!subject || !text) throw new AppError(400, "An email needs a subject and some text");
  if (!(auto ? mayAutoEmail(to, env) : mayEmail(to, env))) {
    throw new AppError(409, "That address is not on EMAIL_ALLOWLIST");
  }
  const files = input.files ?? [];
  if (files.reduce((sum, f) => sum + f.bytes.length, 0) > MAX_EMAIL_FILES_BYTES) {
    throw new AppError(400, "Not sent: the files are larger than 20 MB together");
  }
  const found = sensitiveIn([subject, text, ...files.map((f) => f.name)].join("\n"));
  if (found.length > 0) {
    const named = found.map((reason) => SCREEN_REASON_LABELS[reason]).join(" and ");
    throw new AppError(400, `Not sent: it reads like it contains ${named}`);
  }

  let clientId: string | null = null;
  if (input.projectId) {
    const [project] = await db
      .select({ clientId: projects.clientId })
      .from(projects)
      .where(eq(projects.id, input.projectId));
    if (!project) throw new AppError(404, "Project not found");
    clientId = project.clientId;
  } else {
    clientId = (await whose(db, to, [])).clientId;
  }

  const messageId = `<${randomUUID()}@${mailbox.address.split("@")[1]}>`;
  const row = {
    address: to,
    subject,
    body: text,
    messageId,
    inReplyTo: input.inReplyTo ?? null,
    clientId,
    projectId: input.projectId ?? null,
    // Nobody pressed send: a reminder or other email the AI or the system sent.
    automatic: auto,
    occurredAt: now,
  };
  try {
    await mailbox.send({ messageId, to, subject, text, inReplyTo: input.inReplyTo, ...(files.length ? { files } : {}) });
  } catch (error) {
    await db.insert(emails).values({ ...row, state: "failed" });
    throw new AppError(502, `The mail server did not take it: ${(error as Error).message}`);
  }
  const [sent] = await db
    .insert(emails)
    .values({ ...row, state: "sent" })
    .returning();
  if (input.projectId) {
    await note(
      db,
      input.projectId,
      now,
      `${auto ? "Email sent by the AI assistant" : "Email sent"}: "${subject}"${filesNote(files)}`,
      auto ? "ai" : "system",
    );
  }
  return sent;
}

const filesNote = (files: OutgoingFile[]) =>
  files.length === 0 ? "" : ` (${files.length === 1 ? "1 file" : `${files.length} files`} attached)`;

/** Takes in one message. Returns null if it has been read before. */
export async function ingestEmail(db: Db, mail: IncomingMail, uid: number, now = new Date()) {
  return db.transaction(async (tx) => {
    const [seen] = await tx
      .select({ id: emails.id })
      .from(emails)
      .where(eq(emails.messageId, mail.messageId));
    if (seen) return null;

    const row = {
      address: mail.from,
      messageId: mail.messageId,
      inReplyTo: mail.inReplyTo,
      senderVerified: mail.senderVerified,
      automatic: mail.automatic,
      mailboxUid: uid,
      occurredAt: mail.date ?? now,
    };

    if (mail.bounce) {
      const { failed, originalId } = mail.bounce;
      const [original] = await tx
        .select()
        .from(emails)
        .where(
          and(
            eq(emails.state, "sent"),
            originalId ? eq(emails.messageId, originalId) : eq(emails.address, failed ?? ""),
          ),
        )
        .orderBy(desc(emails.occurredAt))
        .limit(1);
      if (original) {
        await tx
          .update(emails)
          .set({ state: "bounced", updatedAt: now })
          .where(eq(emails.id, original.id));
        if (original.projectId) {
          await note(tx, original.projectId, row.occurredAt, `Email could not be delivered: "${original.subject}"`);
        }
      }
      const [saved] = await tx
        .insert(emails)
        .values({
          ...row,
          state: "bounce_notice",
          subject: "Delivery failed",
          clientId: original?.clientId,
          projectId: original?.projectId,
        })
        .returning();
      return saved;
    }

    const { clientId, projectId, otherAddress } = await whose(tx, mail.from, [
      mail.inReplyTo,
      ...(mail.references ?? []),
    ]);
    // Mail nobody can be matched to is listed for a person to place. Either way, whatever
    // must never be stored is masked and the rest kept, so June and the team can still
    // read what was asked; `heldBack` says what was taken out.
    const found = sensitiveIn(`${mail.subject}\n${mail.text}`);
    const heldBack =
      found.length > 0 ? found.map((reason) => SCREEN_REASON_LABELS[reason]).join(" and ") : null;
    const [saved] = await tx
      .insert(emails)
      .values({
        ...row,
        // A reply in our thread from another address cannot be taken as the client's own.
        senderVerified: otherAddress ? false : row.senderVerified,
        state: clientId ? "received" : "unmatched",
        subject: heldBack ? redactText(mail.subject).text : mail.subject,
        body: heldBack ? redactText(mail.text).text : mail.text,
        heldBack,
        clientId,
        projectId,
      })
      .returning();
    // Files a client sent are kept for June and the team to read. A stranger's are not,
    // and are not there to keep once a person places the mail: the client can send them again.
    if (clientId) {
      for (const file of mail.attachments) {
        await keepFile(tx, {
          clientId,
          projectId,
          source: "email",
          sourceRef: saved.id,
          name: file.name,
          contentType: file.contentType,
          receivedAt: row.occurredAt,
          bytes: file.bytes,
        });
      }
    }
    if (projectId) {
      const doubt = saved.senderVerified === false ? " (the sender could not be verified)" : "";
      const what = mail.automatic ? "Automatic reply received" : "Email received from the client";
      await note(tx, projectId, row.occurredAt, `${what}${doubt}`);
    }
    return saved;
  });
}

/** Reads what has arrived since last time. */
export async function checkMail(db: Db, mailbox: Mailbox, now = new Date()) {
  const [{ last }] = await db
    .select({ last: max(emails.mailboxUid) })
    .from(emails)
    .where(isNotNull(emails.mailboxUid));
  const taken = [];
  for (const { uid, raw } of await mailbox.fetchAfter(last)) {
    const saved = await ingestEmail(db, await parseMail(raw), uid, now);
    if (saved) taken.push(saved);
  }
  return taken;
}

const MAIL_LOCK = 84720014;

/**
 * Reads new mail unless someone else is reading it right now (the worker, or a call that
 * asked for a fresh look). Null when it was already being read.
 */
export async function checkMailOnce(db: Db, mailbox: Mailbox, now = new Date()) {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ got: boolean }>(sql`select pg_try_advisory_xact_lock(${MAIL_LOCK}) as got`);
    if (!rows[0]?.got) return null;
    return checkMail(tx, mailbox, now);
  });
}

const UNMATCHED_SHOWN = 50;

/** Mail that came in from an address no client has, newest first, for a person to place. */
export async function listUnmatchedEmails(db: Db): Promise<UnmatchedEmailDto[]> {
  const rows = await db
    .select()
    .from(emails)
    .where(and(eq(emails.state, "unmatched"), eq(emails.automatic, false)))
    .orderBy(desc(emails.occurredAt))
    .limit(UNMATCHED_SHOWN);
  return rows.map((row) => ({
    id: row.id,
    address: row.address,
    subject: row.subject,
    body: row.body,
    heldBack: row.heldBack,
    occurredAt: row.occurredAt.toISOString(),
    senderVerified: row.senderVerified,
  }));
}

/**
 * Puts unmatched mail on the book it is about, and its client, as if it had been matched
 * when it came in: it is noted on the book's timeline and June and the AI can read it.
 */
export async function placeEmail(db: Db, actor: StaffDto, emailId: string, input: unknown, now = new Date()) {
  const { projectId } = parse(emailPlacement, input);
  return db.transaction(async (tx) => {
    const [mail] = await tx
      .select()
      .from(emails)
      .where(eq(emails.id, parseId(emailId)))
      .for("update");
    if (!mail) throw new AppError(404, "Email not found");
    if (mail.state !== "unmatched") throw new AppError(409, "That email has already been placed");
    const [book] = await tx
      .select({ clientId: projects.clientId })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!book) throw new AppError(404, "Project not found");
    const [placed] = await tx
      .update(emails)
      .set({ state: "received", clientId: book.clientId, projectId, updatedAt: now })
      .where(eq(emails.id, mail.id))
      .returning();
    const doubt = mail.senderVerified === false ? ", the sender could not be verified" : "";
    await note(tx, projectId, mail.occurredAt, `Email received from ${mail.address} (placed on this book by ${actor.name}${doubt})`);
    return { id: placed.id, projectId };
  });
}

export const listEmails = (db: Db, limit = 20) =>
  db.select().from(emails).orderBy(desc(emails.occurredAt)).limit(limit);

/** One email on a project, for account management to inspect from an AI citation. */
export async function getProjectEmail(
  db: Db,
  projectId: string,
  emailId: string,
): Promise<ProjectEmailDto> {
  const [row] = await db
    .select()
    .from(emails)
    .where(and(eq(emails.id, parseId(emailId)), eq(emails.projectId, parseId(projectId))));
  if (!row) throw new AppError(404, "Email not found");
  return {
    id: row.id,
    projectId: row.projectId!,
    direction: row.state === "received" ? "from_client" : "to_client",
    subject: row.subject,
    body: row.body ?? "",
    address: row.address,
    occurredAt: row.occurredAt.toISOString(),
    verified: row.state === "received" ? row.senderVerified : null,
    automatic: row.automatic,
  };
}
